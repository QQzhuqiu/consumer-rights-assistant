import { NextResponse } from 'next/server';
import {
  createCommunicationResponse, validateCommunicationInput,
} from '@/lib/communication';

export const runtime = 'nodejs';

/** 与原摘要相同：只有服务端读取密钥；客户端预览并明确确认后才POST。 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > 5000) return NextResponse.json({ success: false, error: { code: 'INPUT_TOO_LARGE', message: '请求内容过长。' } }, { status: 400 });
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ success: false, error: { code: 'INVALID_JSON', message: '请求体不是合法JSON。' } }, { status: 400 });
  }
  const checked = validateCommunicationInput(body);
  if (!checked.ok) return NextResponse.json({ success: false, error: { code: 'INVALID_INPUT', message: checked.message } }, { status: 400 });

  // 单独的本机开关供隔离验收使用，不让存在于机器上的密钥导致意外外发。
  return NextResponse.json(await createCommunicationResponse(checked.input, process.env.DEEPSEEK_API_KEY, {
    disableModel: process.env.PZ_DISABLE_MODEL === '1',
  }));
}

export async function GET() {
  return NextResponse.json({ success: false, error: { code: 'METHOD_NOT_ALLOWED', message: '该接口只接受POST请求。' } }, { status: 405, headers: { Allow: 'POST' } });
}
