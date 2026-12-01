import { supabase } from './supabase'

/**
 * Licitação — o sistema da Licitação 448/2026 (Arapongas) dentro do Gestão.
 *
 * Ele nasceu como um HTML avulso que guardava tudo no navegador de cada um:
 * duas pessoas trabalhando viam duas versões diferentes dos empenhos. Aqui a
 * tela continua a mesma (public/licitacao-app.html), mas os dados moram no
 * banco e o login é o da BIM Fire.
 *
 * Cada licitação é um documento só, com número de versão. Salvar em cima de
 * uma versão que outra pessoa já mudou dá conflito em vez de apagar o
 * trabalho dela — a tela recarrega e avisa.
 */

export type MetaLicitacao = {
  nome: string
  cliente: string
  ata?: string
  pregao?: string
  secretarias?: string[]
  drive?: string
}

export type Licitacao = {
  id: string
  meta: MetaLicitacao
  dados: Record<string, unknown>
  versao: number
  /** Só vem para quem administra: é o que o botão "restaurar" usa. */
  originais?: Record<string, unknown> | null
}

export async function carregarLicitacoes(comOriginais: boolean): Promise<Licitacao[]> {
  const colunas = 'id, meta, dados, versao, ordem' + (comOriginais ? ', dados_originais' : '')
  const { data, error } = await supabase
    .from('lic_licitacoes')
    .select(colunas)
    .eq('arquivada', false)
    .order('ordem')
  if (error) throw new Error(error.message)
  return ((data as unknown as (Licitacao & { dados_originais?: Record<string, unknown> | null })[]) || []).map(
    (r) => ({ id: r.id, meta: r.meta, dados: r.dados, versao: r.versao, originais: r.dados_originais ?? null })
  )
}

export async function carregarUma(id: string, comOriginais: boolean): Promise<Licitacao | null> {
  const colunas = 'id, meta, dados, versao' + (comOriginais ? ', dados_originais' : '')
  const { data, error } = await supabase.from('lic_licitacoes').select(colunas).eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  const r = data as unknown as Licitacao & { dados_originais?: Record<string, unknown> | null }
  return { id: r.id, meta: r.meta, dados: r.dados, versao: r.versao, originais: r.dados_originais ?? null }
}

export class ConflitoDeVersao extends Error {}

/** Devolve a versão nova. */
export async function salvarLicitacao(
  id: string,
  dados: unknown,
  versao: number,
  motivo: string | null
): Promise<number> {
  const { data, error } = await supabase.rpc('lic_salvar', {
    p_id: id,
    p_dados: dados,
    p_versao: versao,
    p_motivo: motivo,
  })
  if (error) {
    if (/conflito/.test(error.message)) throw new ConflitoDeVersao('conflito')
    if (/sem_permissao/.test(error.message)) throw new Error('Seu perfil não pode salvar nesta licitação.')
    throw new Error(error.message)
  }
  return data as number
}

export async function salvarMeta(id: string, meta: MetaLicitacao) {
  const { error } = await supabase.rpc('lic_salvar_meta', { p_id: id, p_meta: meta })
  if (error) {
    if (/sem_permissao/.test(error.message)) throw new Error('Só quem administra pode criar ou editar licitações.')
    if (/obrigatorios/.test(error.message)) throw new Error('Preencha nome e cliente.')
    throw new Error(error.message)
  }
}
