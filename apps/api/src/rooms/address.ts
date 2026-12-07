import type { IncomingHttpHeaders } from 'node:http';
import { BlockList, isIPv6 } from 'node:net';

// pares em que se confia no cabeçalho do túnel; o BlockList também casa a forma ::ffff: com as redes IPv4
const trusted = new BlockList();
trusted.addSubnet('127.0.0.0', 8);
trusted.addSubnet('10.0.0.0', 8);
trusted.addSubnet('172.16.0.0', 12);
trusted.addSubnet('192.168.0.0', 16);
trusted.addAddress('::1', 'ipv6');
trusted.addSubnet('fc00::', 7, 'ipv6');

/**
 * Endereço de origem para a conta de erros de senha. Atrás do cloudflared o par TCP é o próprio túnel para todos,
 * então vale o `CF-Connecting-IP` (que o Cloudflare sobrescreve), mas só vindo de loopback ou rede privada.
 */
export function clientAddress(peer: string, headers: IncomingHttpHeaders): string {
  const cf = headers['cf-connecting-ip'];
  const value = typeof cf === 'string' ? cf.trim() : '';
  return value && value.length <= 64 && isTrusted(peer) ? value : peer;
}

function isTrusted(peer: string): boolean {
  try {
    return trusted.check(peer, isIPv6(peer) ? 'ipv6' : 'ipv4');
  } catch {
    return false; // par que não é IP (não acontece com TCP): não confia
  }
}
