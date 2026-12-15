export type SummaryRequestToken = Readonly<{
  generation: number;
  inputKey: string;
}>;

export type SummaryRequestState = ReturnType<typeof createSummaryRequestState>;

/**
 * 每个摘要组件独有的请求闸门。不包含 React、网络或计时器；
 * 输入变化、取消和卸载都会让已有 token 永久失效。
 */
export function createSummaryRequestState(initialInputKey: string) {
  let mounted = true;
  let inputKey = initialInputKey;
  let generation = 0;
  let active: SummaryRequestToken | null = null;
  const isCurrent = (token: SummaryRequestToken) =>
    mounted &&
    active === token &&
    token.generation === generation &&
    token.inputKey === inputKey;
  const cancel = () => {
    generation += 1;
    active = null;
  };
  return {
    mount() {
      mounted = true;
    },
    unmount() {
      mounted = false;
      cancel();
    },
    replaceInput(nextInputKey: string) {
      if (nextInputKey === inputKey) return false;
      inputKey = nextInputKey;
      cancel();
      return true;
    },
    begin(): SummaryRequestToken {
      const token = { generation: ++generation, inputKey };
      active = token;
      return token;
    },
    isCurrent,
    cancel,
    finish(token: SummaryRequestToken) {
      if (!isCurrent(token)) return false;
      active = null;
      return true;
    },
  };
}

/**
 * 成功与失败共用同一道闸门；旧请求连关闭对话框和结束 loading 都不能执行。
 * transport 可注入延迟或失败响应，在测试中不产生真实请求。
 */
export async function runGuardedSummaryRequest<T>({
  state,
  token,
  transport,
  fallback,
  commit,
  settled,
}: {
  state: SummaryRequestState;
  token: SummaryRequestToken;
  transport: () => Promise<T>;
  fallback: () => T;
  commit: (value: T) => void;
  settled: () => void;
}): Promise<void> {
  if (!state.isCurrent(token)) return;
  try {
    let value: T;
    try {
      value = await transport();
    } catch {
      if (!state.isCurrent(token)) return;
      value = fallback();
    }
    if (!state.isCurrent(token)) return;
    commit(value);
  } finally {
    if (state.finish(token)) settled();
  }
}
