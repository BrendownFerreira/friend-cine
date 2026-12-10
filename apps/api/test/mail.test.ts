import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMailer, inviteMail, resetMail } from '../src/mail/index.js';
import { makeAuthApp } from './auth.helpers.js';

let app: FastifyInstance | undefined;
afterEach(() => app?.close());

describe('envio de e-mail', () => {
  it('sem MAIL_DRIVER não há envio: createMailer devolve null e /auth/me diz mail: false', async () => {
    expect(createMailer({})).toBeNull();
    expect(createMailer({ MAIL_DRIVER: '' })).toBeNull();
    ({ app } = await makeAuthApp());
    expect(app.mailer).toBeNull();
    expect((await app.inject({ url: '/api/v1/auth/me' })).json()).toEqual({ account: null, mail: false, publicUrl: null });
  });

  it('MAIL_DRIVER desconhecido recusa a subida com a mensagem', () => {
    expect(() => createMailer({ MAIL_DRIVER: 'smtp' })).toThrow('MAIL_DRIVER "smtp" ainda não existe: deixe vazio');
  });

  it('com um envio injetado, /auth/me diz mail: true', async () => {
    const send = vi.fn();
    ({ app } = await makeAuthApp({}, { mailer: { send } }));
    expect((await app.inject({ url: '/api/v1/auth/me' })).json()).toEqual({ account: null, mail: true, publicUrl: null });
    expect(send).not.toHaveBeenCalled();
  });

  it('textos do convite e da redefinição: assunto e corpo em português, com o link e a validade', () => {
    const c = inviteMail({ link: 'http://h/convite#t', invitedBy: 'Dona' });
    expect(c.subject).toBe('Convite para o Friend Cine');
    expect(c.text).toContain('http://h/convite#t');
    expect(c.text).toContain('Dona');
    expect(c.text).toContain('7 dias');
    const r = resetMail({ link: 'http://h/redefinir#t' });
    expect(r.subject).toBe('Redefinição de senha do Friend Cine');
    expect(r.text).toContain('http://h/redefinir#t');
    expect(r.text).toContain('24 horas');
  });
});
