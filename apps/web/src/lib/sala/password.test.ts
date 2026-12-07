import { describe, expect, it } from 'vitest';
import { readPasswordFragment, shareLink } from './password';

describe('senha no endereço', () => {
  it('lê a senha do fragmento', () => {
    expect(readPasswordFragment('#senha=123456')).toBe('123456');
    expect(readPasswordFragment('#senha=007')).toBe('007');
    expect(readPasswordFragment('#x=1&senha=12')).toBe('12');
  });

  it('fragmento ausente ou fora do formato é ignorado', () => {
    for (const h of ['', '#', '#senha=', '#senha=abc', '#senha=1234567', '#outra=12']) expect(readPasswordFragment(h)).toBeNull();
  });

  it('link com e sem a senha', () => {
    expect(shareLink('https://cine.exemplo', 'ab12cd34', '007')).toBe('https://cine.exemplo/sala/ab12cd34#senha=007');
    expect(shareLink('https://cine.exemplo', 'ab12cd34')).toBe('https://cine.exemplo/sala/ab12cd34');
  });
});
