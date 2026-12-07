import type { IncomingHttpHeaders } from 'node:http';
import { BlockList, isIP, isIPv6 } from 'node:net';

// pares em que se confia no cabeçalho do túnel; o BlockList também casa a forma ::ffff: com as redes IPv4
const trusted = new BlockList();
trusted.addSubnet('127.0.0.0', 8);
trusted.addSubnet('10.0.0.0', 8);
trusted.addSubnet('172.16.0.0', 12);
trusted.addSubnet('192.168.0.0', 16);
trusted.addAddress('::1', 'ipv6');
trusted.addSubnet('fc00::', 7, 'ipv6');

/**
 * Chave do endereço de origem para a conta de erros de senha. Atrás do cloudflared o par TCP é o próprio túnel para
 * todos, então, com `trustCf` (TRUST_CF_CONNECTING_IP) ligado, vale o `CF-Connecting-IP` (que o Cloudflare
 * sobrescreve), mas só vindo de loopback ou rede privada; desligado, um proxy local repassaria o cabeçalho forjado.
 */
export function clientAddress(peer: string, headers: IncomingHttpHeaders, trustCf: boolean): string {
  const cf = headers['cf-connecting-ip'];
  const value = typeof cf === 'string' ? cf.trim() : '';
  const useCf = trustCf && value.length <= 64 && isIP(value) !== 0 && isTrusted(peer);
  return addressKey(useCf ? value : peer);
}

function isTrusted(peer: string): boolean {
  try {
    return trusted.check(peer, isIPv6(peer) ? 'ipv6' : 'ipv4');
  } catch {
    return false; // par que não é IP (não acontece com TCP): não confia
  }
}

/** IPv4 mapeado vira IPv4; IPv6 vira o prefixo /64, senão trocar de endereço dentro da própria rede zeraria a conta. */
function addressKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1]!;
  if (!isIPv6(ip)) return ip;
  const [head = '', tail] = ip.split('%')[0]!.split('::');
  const groups = (s: string | undefined) => (s ? s.split(':') : []);
  const h = groups(head);
  const t = groups(tail);
  const full = tail === undefined ? h : [...h, ...Array<string>(8 - h.length - t.length).fill('0'), ...t];
  return `${full.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}
