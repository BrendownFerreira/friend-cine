import type { Config } from '../config.js';

/** Envio de e-mail. Só a porta: nenhum driver existe ainda (o de SMTP vem depois, com a origem do link resolvida). */
export interface Mailer {
  send(m: { to: string; subject: string; text: string }): Promise<void>;
}

/** Sem MAIL_DRIVER (ou vazio): nulo, o servidor não envia e-mail. Outro valor recusa a subida, para um erro de digitação não passar calado. */
export function createMailer(config: Pick<Config, 'MAIL_DRIVER'>): Mailer | null {
  const driver = config.MAIL_DRIVER?.trim();
  if (!driver) return null;
  throw new Error(`MAIL_DRIVER "${driver}" ainda não existe: deixe vazio`);
}

export function inviteMail({ link, invitedBy }: { link: string; invitedBy: string }): { subject: string; text: string } {
  return {
    subject: 'Convite para o Friend Cine',
    text: `${invitedBy} te convidou para o Friend Cine.\n\nPara criar a sua conta, abra o link abaixo e escolha uma senha:\n${link}\n\nO convite vale por 7 dias e só pode ser usado uma vez.\n`,
  };
}

export function resetMail({ link }: { link: string }): { subject: string; text: string } {
  return {
    subject: 'Redefinição de senha do Friend Cine',
    text: `Para escolher uma senha nova para a sua conta do Friend Cine, abra o link abaixo:\n${link}\n\nO link vale por 24 horas e só pode ser usado uma vez. Usá-lo encerra as sessões abertas da conta.\n`,
  };
}
