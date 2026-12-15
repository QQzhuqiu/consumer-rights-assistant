import assert from 'node:assert/strict';
import test from 'node:test';
import { createEvidenceFileLoader, validateEvidenceFile } from '@/lib/evidence-file';

function file(name = 'synthetic.png', content = 'synthetic image') {
  return new File([content], name, { type: 'image/png' });
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function harness(decoder: (url: string, signal: AbortSignal) => Promise<void> = async () => {}) {
  const created: string[] = [];
  const revoked: string[] = [];
  let id = 0;
  const loader = createEvidenceFileLoader({
    createObjectURL: () => {
      const url = `blob:synthetic-${created.length + 1}`;
      created.push(url);
      return url;
    },
    revokeObjectURL: (url) => revoked.push(url),
    decodeImage: decoder,
    createId: () => `material-${++id}`,
  });
  return { loader, created, revoked };
}

test('拒绝空文件、未知MIME与超限文件，不创建地址或改变当前材料', async () => {
  const { loader, created } = harness();
  const empty = file('empty.png', '');
  assert.match(validateEvidenceFile(empty)!, /为空/);
  assert.equal((await loader.select(empty)).status, 'error');
  assert.equal((await loader.select(new File(['bad'], 'bad.txt', { type: 'text/plain' }))).status, 'error');
  assert.match(validateEvidenceFile({ size: 10 * 1024 * 1024 + 1, type: 'image/png' } as File)!, /10 MiB/);
  assert.equal(created.length, 0);
  assert.equal(loader.getCurrent(), null);
});

test('图片解码成功前保留当前文件；成功后才撤销旧地址并发布新材料', async () => {
  const waiting = deferred();
  let count = 0;
  const { loader, created, revoked } = harness(async () => {
    if (++count === 2) await waiting.promise;
  });
  const first = await loader.select(file('old.png'));
  assert.equal(first.status, 'success');
  const old = loader.getCurrent();
  const replacing = loader.select(file('new.png'));
  assert.equal(loader.getCurrent(), old);
  assert.equal(created.length, 2);
  assert.deepEqual(revoked, []);
  waiting.resolve();
  const second = await replacing;
  assert.equal(second.status, 'success');
  assert.equal(loader.getCurrent()!.file.name, 'new.png');
  assert.notEqual(loader.getCurrent()!.material.id, old!.material.id);
  assert.deepEqual(revoked, ['blob:synthetic-1']);
  loader.dispose();
  assert.deepEqual(revoked, created);
});

test('图片解码失败回收候选地址，保留原文件、材料引用和地址', async () => {
  let count = 0;
  const { loader, revoked } = harness(async () => {
    if (++count === 2) throw new Error('图片无法解码');
  });
  await loader.select(file('valid.png'));
  const original = loader.getCurrent();
  const result = await loader.select(file('broken.png'));
  assert.equal(result.status, 'error');
  assert.equal(loader.getCurrent(), original);
  assert.deepEqual(revoked, ['blob:synthetic-2']);
  loader.dispose();
});

test('连续选择立即回收旧pending，迟到成功不能覆盖更新的选择', async () => {
  const firstDecode = deferred();
  const { loader, revoked } = harness(async (url) => {
    if (url === 'blob:synthetic-1') await firstDecode.promise;
  });
  const first = loader.select(file('first.png'));
  const second = await loader.select(file('second.png'));
  assert.equal(second.status, 'success');
  assert.deepEqual(revoked, ['blob:synthetic-1']);
  firstDecode.resolve();
  assert.equal((await first).status, 'cancelled');
  assert.equal(loader.getCurrent()!.file.name, 'second.png');
  assert.deepEqual(revoked, ['blob:synthetic-1']);
  loader.dispose();
});

test('无效新选择会取消旧pending，旧decode失败也不能覆盖当前状态', async () => {
  const late = deferred();
  const { loader, revoked } = harness(() => late.promise);
  const pending = loader.select(file());
  const invalid = await loader.select(file('empty.png', ''));
  assert.equal(invalid.status, 'error');
  assert.deepEqual(revoked, ['blob:synthetic-1']);
  late.reject(new Error('迟到的损坏图片错误'));
  assert.equal((await pending).status, 'cancelled');
  assert.equal(loader.getCurrent(), null);
  loader.dispose();
});

test('取消选择只撤销待检查文件，保留当前预览', async () => {
  const late = deferred();
  let count = 0;
  const { loader, revoked } = harness(async () => {
    if (++count === 2) await late.promise;
  });
  await loader.select(file('kept.png'));
  const original = loader.getCurrent();
  const pending = loader.select(file('cancelled.png'));
  loader.cancelPending();
  assert.equal(loader.getCurrent(), original);
  assert.deepEqual(revoked, ['blob:synthetic-2']);
  late.resolve();
  assert.equal((await pending).status, 'cancelled');
  loader.dispose();
});

test('移除立即回收当前和pending，迟到decode不得复活已移除的材料', async () => {
  const late = deferred();
  let count = 0;
  const { loader, revoked } = harness(async () => {
    if (++count === 2) await late.promise;
  });
  await loader.select(file('current.png'));
  const pending = loader.select(file('pending.png'));
  loader.clear();
  assert.equal(loader.getCurrent(), null);
  assert.deepEqual(revoked.sort(), ['blob:synthetic-1', 'blob:synthetic-2']);
  late.resolve();
  assert.equal((await pending).status, 'cancelled');
  assert.equal(loader.getCurrent(), null);
  assert.equal(revoked.length, 2);
});

test('卸载立即回收全部地址，迟到成功与后续select均不可发布', async () => {
  const late = deferred();
  const { loader, created, revoked } = harness(() => late.promise);
  const pending = loader.select(file('old-transaction.png'));
  loader.dispose();
  assert.deepEqual(revoked, created);
  late.resolve();
  assert.equal((await pending).status, 'cancelled');
  assert.equal(loader.getCurrent(), null);
  assert.equal((await loader.select(file('must-not-load.png'))).status, 'cancelled');
  assert.equal(created.length, 1);
});

test('URL创建异常保持原文件和材料引用', async () => {
  let attempts = 0;
  const revoked: string[] = [];
  const loader = createEvidenceFileLoader({
    createObjectURL: () => {
      if (++attempts === 2) throw new Error('对象地址无法创建');
      return 'blob:original';
    },
    revokeObjectURL: (url) => revoked.push(url),
    decodeImage: async () => {},
    createId: () => 'original-material',
  });
  await loader.select(file());
  const original = loader.getCurrent();
  assert.equal((await loader.select(file('new.png'))).status, 'error');
  assert.equal(loader.getCurrent(), original);
  assert.deepEqual(revoked, []);
  loader.dispose();
  assert.deepEqual(revoked, ['blob:original']);
});

test('PDF只做标识检查，明显非法内容被拒绝，有标识不声称完整文档有效', async () => {
  const { loader, created } = harness(async () => { throw new Error('PDF不应走图片decode'); });
  const bad = await loader.select(new File(['not PDF'], 'invalid.pdf', { type: 'application/pdf' }));
  assert.equal(bad.status, 'error');
  assert.equal(created.length, 0);
  const sample = await loader.select(new File(['%PDF-1.7 synthetic header only'], 'header.pdf', { type: 'application/pdf' }));
  assert.equal(sample.status, 'success');
  assert.equal(loader.getCurrent()!.kind, 'pdf');
  loader.dispose();
});
