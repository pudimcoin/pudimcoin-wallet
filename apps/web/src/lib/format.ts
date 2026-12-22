import { COIN_SATS } from '@pudimcoin/shared';

export function formatPudim(satsInput: string | bigint, maxDecimals = 8): string {
  const sats = typeof satsInput === 'string' ? BigInt(satsInput) : satsInput;
  const neg = sats < 0n;
  const abs = neg ? -sats : sats;
  const whole = abs / COIN_SATS;
  const frac = (abs % COIN_SATS).toString().padStart(8, '0').slice(0, maxDecimals).replace(/0+$/, '');
  const formatted = frac.length > 0 ? `${whole.toLocaleString('pt-BR')},${frac}` : whole.toLocaleString('pt-BR');
  return neg ? `-${formatted}` : formatted;
}

export function parsePudimToSats(input: string): bigint | null {
  const clean = input.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,8})?$/.test(clean)) return null;
  const [wholePart = '0', fracPart = ''] = clean.split('.');
  const sats = BigInt(wholePart) * COIN_SATS + BigInt(fracPart.padEnd(8, '0'));
  return sats > 0n ? sats : null;
}

export function shortenAddress(addr: string, head = 10, tail = 8): string {
  if (addr.length <= head + tail + 3) return addr;
  return `${addr.slice(0, head)}...${addr.slice(-tail)}`;
}

export function formatTimestamp(unixSec: number | null): string {
  if (!unixSec) return 'Agora';
  return new Date(unixSec * 1000).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
