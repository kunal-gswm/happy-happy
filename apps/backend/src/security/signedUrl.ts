import crypto from 'node:crypto';

export function signMediaToken(
  payload: { fileId: string; exp: number },
  secret: string
): string {
  const data = `${payload.fileId}.${payload.exp}`;
  const sig = crypto.createHmac('sha256', secret).update(data).digest('hex');
  return `${data}.${sig}`;
}

export function verifyMediaToken(
  token: string,
  secret: string
): { fileId: string; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [fileId, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!fileId || !Number.isFinite(exp) || exp < Date.now()) {
    return null;
  }
  const expected = crypto.createHmac('sha256', secret).update(`${fileId}.${exp}`).digest('hex');
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return null;
    }
  } catch {
    return null;
  }
  return { fileId, exp };
}
