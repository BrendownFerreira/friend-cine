/** Quem fez, como vai para a atividade: o nome mostrado e a conta (nula no que o próprio servidor faz). */
export interface Actor {
  name: string;
  accountId: number | null;
}
