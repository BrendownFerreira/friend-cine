import { describe, expect, it } from 'vitest';
import { clientAddress } from '../src/rooms/address.js';

describe('clientAddress', () => {
  it('par público ignora o cabeçalho', () => expect(clientAddress('203.0.113.9', { 'cf-connecting-ip': '1.2.3.4' })).toBe('203.0.113.9'));
  it('loopback usa o CF-Connecting-IP', () => expect(clientAddress('127.0.0.1', { 'cf-connecting-ip': ' 1.2.3.4 ' })).toBe('1.2.3.4'));
  it('loopback IPv6 mapeado usa o cabeçalho', () => expect(clientAddress('::ffff:127.0.0.1', { 'cf-connecting-ip': '2001:db8::1' })).toBe('2001:db8::1'));
  it('rede privada usa o cabeçalho', () => expect(clientAddress('192.168.2.14', { 'cf-connecting-ip': '1.2.3.4' })).toBe('1.2.3.4'));
  it('172.32 não é privada', () => expect(clientAddress('172.32.0.1', { 'cf-connecting-ip': '1.2.3.4' })).toBe('172.32.0.1'));
  it('sem cabeçalho fica o par', () => expect(clientAddress('127.0.0.1', {})).toBe('127.0.0.1'));
  it('cabeçalho repetido ou longo é ignorado', () => {
    expect(clientAddress('127.0.0.1', { 'cf-connecting-ip': ['1.2.3.4', '5.6.7.8'] as unknown as string })).toBe('127.0.0.1');
    expect(clientAddress('127.0.0.1', { 'cf-connecting-ip': 'x'.repeat(65) })).toBe('127.0.0.1');
  });
  it('X-Forwarded-For não é usado', () => expect(clientAddress('127.0.0.1', { 'x-forwarded-for': '1.2.3.4' })).toBe('127.0.0.1'));
});
