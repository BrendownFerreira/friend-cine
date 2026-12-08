import { describe, expect, it } from 'vitest';
import { clientAddress } from '../src/rooms/address.js';

const cf = (v: string) => ({ 'cf-connecting-ip': v });

describe('clientAddress', () => {
  it('par público ignora o cabeçalho', () => expect(clientAddress('203.0.113.9', cf('1.2.3.4'), true)).toBe('203.0.113.9'));
  it('loopback usa o CF-Connecting-IP', () => expect(clientAddress('127.0.0.1', cf(' 1.2.3.4 '), true)).toBe('1.2.3.4'));
  it('loopback IPv6 mapeado usa o cabeçalho', () => expect(clientAddress('::ffff:127.0.0.1', cf('2001:db8::1'), true)).toBe('2001:db8:0:0::/64'));
  it('rede privada usa o cabeçalho', () => expect(clientAddress('192.168.0.20', cf('1.2.3.4'), true)).toBe('1.2.3.4'));
  it('172.32 não é privada', () => expect(clientAddress('172.32.0.1', cf('1.2.3.4'), true)).toBe('172.32.0.1'));
  it('sem cabeçalho fica o par', () => expect(clientAddress('127.0.0.1', {}, true)).toBe('127.0.0.1'));
  it('cabeçalho repetido, longo ou que não é IP é ignorado', () => {
    expect(clientAddress('127.0.0.1', { 'cf-connecting-ip': ['1.2.3.4', '5.6.7.8'] as unknown as string }, true)).toBe('127.0.0.1');
    expect(clientAddress('127.0.0.1', cf('x'.repeat(65)), true)).toBe('127.0.0.1');
    expect(clientAddress('127.0.0.1', cf('visitante-1'), true)).toBe('127.0.0.1');
    expect(clientAddress('127.0.0.1', cf('1.2.3.4, 5.6.7.8'), true)).toBe('127.0.0.1');
  });
  it('X-Forwarded-For não é usado', () => expect(clientAddress('127.0.0.1', { 'x-forwarded-for': '1.2.3.4' }, true)).toBe('127.0.0.1'));
  it('com trustCf desligado vale sempre o par', () => {
    expect(clientAddress('127.0.0.1', cf('1.2.3.4'), false)).toBe('127.0.0.1');
    expect(clientAddress('192.168.0.20', cf('1.2.3.4'), false)).toBe('192.168.0.20');
  });

  describe('chave da conta de erros', () => {
    it('IPv6 conta pelo /64', () => {
      expect(clientAddress('127.0.0.1', cf('2001:db8::1'), true)).toBe(clientAddress('127.0.0.1', cf('2001:db8::2'), true));
      expect(clientAddress('127.0.0.1', cf('2001:db8:0:1::1'), true)).toBe('2001:db8:0:1::/64');
      expect(clientAddress('127.0.0.1', cf('2001:db8:0:1::1'), true)).not.toBe(clientAddress('127.0.0.1', cf('2001:db8:0:2::1'), true));
      expect(clientAddress('2001:DB8:0:1:aaaa:bbbb:cccc:dddd', {}, false)).toBe('2001:db8:0:1::/64');
    });
    it('IPv4 mapeado vira IPv4', () => {
      expect(clientAddress('::ffff:203.0.113.5', {}, false)).toBe('203.0.113.5');
      expect(clientAddress('127.0.0.1', cf('::ffff:203.0.113.5'), true)).toBe('203.0.113.5');
    });
    it('::1 sem cabeçalho dá chave estável', () => {
      expect(clientAddress('::1', {}, true)).toBe('0:0:0:0::/64');
      expect(clientAddress('::1', {}, true)).toBe(clientAddress('::1', {}, false));
    });
  });
});
