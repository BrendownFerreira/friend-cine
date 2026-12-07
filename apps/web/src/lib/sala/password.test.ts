import { describe, expect, it } from 'vitest';
import { readPasswordFragment, shareLink } from './password';

describe('senha no endereço', () => {
  it('lê a senha do fragmento', () => {
    expect(readPasswordFragment('#senha=123456')).toBe('123456');
    expect(readPasswordFragment('#senha=000007')).toBe('000007');
    expect(readPasswordFragment('#x=1&senha=120000')).toBe('120000');
  });

  it('fragmento ausente ou fora do formato é ignorado', () => {
    for (const h of ['', '#', '#senha=', '#senha=abc', '#senha=1234567', '#senha=12345', '#outra=12']) expect(readPasswordFragment(h)).toBeNull();
  });

  it('link com e sem a senha', () => {
    expect(shareLink('https://cine.exemplo', 'ab12cd34', '000007')).toBe('https://cine.exemplo/sala/ab12cd34#senha=000007');
    expect(shareLink('https://cine.exemplo', 'ab12cd34')).toBe('https://cine.exemplo/sala/ab12cd34');
  });
});
