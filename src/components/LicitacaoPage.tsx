import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useSessao } from '../lib/sessao'
import { usePermissoes } from '../lib/permissoes'
import { nomeDoUsuario } from '../lib/pendencias'
import {
  ConflitoDeVersao,
  carregarLicitacoes,
  carregarUma,
  salvarLicitacao,
  salvarMeta,
  type Licitacao,
  type MetaLicitacao,
} from '../lib/licitacao'
import Login from './Login'

/** Mensagens que a tela antiga (iframe) manda para cá. */
type Pedido =
  | { lic: 1; tipo: 'pronto' }
  | { lic: 1; tipo: 'salvar'; id: string; dados: unknown; motivo: string | null }
  | { lic: 1; tipo: 'salvarMeta'; id: string; meta: MetaLicitacao; abrir: boolean }
  | { lic: 1; tipo: 'sair' }
  | { lic: 1; tipo: 'gestao' }

type Estado = 'salvo' | 'salvando' | 'pendente' | 'erro'

/** Espera a pessoa parar de digitar antes de mandar para o banco. */
const ESPERA_MS = 700

/**
 * Licitação — endereço próprio, como a MEF e o SENAPPEN.
 *
 * A tela é o sistema que já existia (public/licitacao-app.html), num iframe
 * do mesmo endereço. Esta página faz o que ele não fazia: login, permissão e
 * guardar os dados no banco, para a equipe toda ver a mesma coisa.
 */
export default function LicitacaoPage() {
  const session = useSessao()
  const { pode, carregando: carregandoPerm } = usePermissoes()
  const frame = useRef<HTMLIFrameElement>(null)

  const [estado, setEstado] = useState<Estado>('salvo')
  const [salvoEm, setSalvoEm] = useState<Date | null>(null)
  const [erro, setErro] = useState('')

  // Tudo que muda dentro dos callbacks fica em ref: o listener de mensagens
  // é registrado uma vez só.
  const linhas = useRef(new Map<string, Licitacao>())
  const fila = useRef(new Map<string, { dados: unknown; motivo: string | null }>())
  const salvando = useRef(new Set<string>())
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const perm = useRef({ editar: false, admin: false })
  const usuario = useRef('')

  const podeVer = pode('licitacao.ver')
  perm.current = { editar: pode('licitacao.editar'), admin: pode('licitacao.administrar') }

  function mandar(msg: Record<string, unknown>) {
    frame.current?.contentWindow?.postMessage({ lic: 1, ...msg }, window.location.origin)
  }

  function pacote() {
    return Array.from(linhas.current.values()).map((l) => ({
      id: l.id,
      meta: l.meta,
      dados: l.dados,
      originais: perm.current.admin ? l.originais : undefined,
    }))
  }

  async function recarregarTudo() {
    const lista = await carregarLicitacoes(perm.current.admin)
    linhas.current = new Map(lista.map((l) => [l.id, l]))
  }

  async function iniciar(abrir?: string) {
    try {
      await recarregarTudo()
      mandar({
        tipo: 'iniciar',
        licitacoes: pacote(),
        pode: perm.current,
        usuario: usuario.current,
        abrir: abrir || null,
        trocar: !!abrir,
      })
      setErro('')
    } catch (e) {
      setErro((e as Error).message)
    }
  }

  function atualizarEstado() {
    if (salvando.current.size) setEstado('salvando')
    else if (fila.current.size) setEstado('pendente')
    else setEstado((e) => (e === 'erro' ? e : 'salvo'))
  }

  function agendar(id: string, imediato: boolean) {
    const t = timers.current.get(id)
    if (t) clearTimeout(t)
    timers.current.set(
      id,
      setTimeout(() => {
        timers.current.delete(id)
        void enviar(id)
      }, imediato ? 0 : ESPERA_MS)
    )
    atualizarEstado()
  }

  /** Uma gravação por licitação de cada vez; a mais nova da fila é a que vale. */
  async function enviar(id: string) {
    if (salvando.current.has(id)) return
    const item = fila.current.get(id)
    const linha = linhas.current.get(id)
    if (!item || !linha) return
    fila.current.delete(id)
    salvando.current.add(id)
    atualizarEstado()
    try {
      const nova = await salvarLicitacao(id, item.dados, linha.versao, item.motivo)
      linha.versao = nova
      linha.dados = item.dados as Record<string, unknown>
      setSalvoEm(new Date())
      setErro('')
      setEstado('salvo')
    } catch (e) {
      if (e instanceof ConflitoDeVersao) {
        // Alguém salvou no meio do caminho. Fica valendo o que está no banco.
        fila.current.delete(id)
        const atual = await carregarUma(id, perm.current.admin).catch(() => null)
        if (atual) linhas.current.set(id, atual)
        mandar({
          tipo: 'atualizar',
          licitacoes: pacote(),
          aviso: 'Outra pessoa salvou ao mesmo tempo. A tela foi atualizada — confira sua última alteração.',
        })
        setEstado('salvo')
      } else {
        // Falha de rede: guarda de novo na fila para tentar outra vez.
        if (!fila.current.has(id)) fila.current.set(id, item)
        setErro('Não foi possível salvar: ' + (e as Error).message + ' Tentando de novo...')
        setEstado('erro')
        setTimeout(() => agendar(id, true), 5000)
      }
    } finally {
      salvando.current.delete(id)
      if (fila.current.has(id)) agendar(id, true)
      else atualizarEstado()
    }
  }

  // Nome de quem está logado: é o que a agenda de atividades registra.
  useEffect(() => {
    if (!session) return
    ;(async () => {
      const { data: perfil } = await supabase
        .from('user_profiles')
        .select('nome')
        .eq('user_id', session.user.id)
        .maybeSingle()
      usuario.current =
        (perfil as { nome: string } | null)?.nome || (await nomeDoUsuario()) || session.user.email || ''
    })()
  }, [session])

  useEffect(() => {
    if (!session || carregandoPerm || !podeVer) return

    async function aoReceber(ev: MessageEvent) {
      if (ev.origin !== window.location.origin || ev.source !== frame.current?.contentWindow) return
      const m = ev.data as Pedido
      if (!m || m.lic !== 1) return
      if (m.tipo === 'pronto') {
        if (!usuario.current) usuario.current = (await nomeDoUsuario()) || ''
        await iniciar()
      } else if (m.tipo === 'salvar') {
        if (!perm.current.editar) return
        const anterior = fila.current.get(m.id)
        fila.current.set(m.id, { dados: m.dados, motivo: m.motivo || anterior?.motivo || null })
        agendar(m.id, !!m.motivo)
      } else if (m.tipo === 'salvarMeta') {
        try {
          await salvarMeta(m.id, m.meta)
          await iniciar(m.abrir ? m.id : undefined)
          if (!m.abrir) mandar({ tipo: 'aviso', texto: 'Licitação atualizada.' })
        } catch (e) {
          mandar({ tipo: 'aviso', texto: (e as Error).message })
        }
      } else if (m.tipo === 'sair') {
        await supabase.auth.signOut()
      } else if (m.tipo === 'gestao') {
        window.location.href = '/'
      }
    }
    window.addEventListener('message', aoReceber)

    // Outra pessoa salvou: busca a versão nova, se não estamos no meio de salvar a nossa.
    const canal = supabase
      .channel('licitacao')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lic_licitacoes' }, async (p) => {
        const id = ((p.new as { id?: string })?.id || (p.old as { id?: string })?.id) as string | undefined
        if (!id) return
        if (fila.current.has(id) || salvando.current.has(id)) return
        const minha = linhas.current.get(id)
        const versao = (p.new as { versao?: number })?.versao
        if (minha && versao && versao <= minha.versao) return
        if (!minha || p.eventType !== 'UPDATE') {
          await recarregarTudo().catch(() => {})
        } else {
          const atual = await carregarUma(id, perm.current.admin).catch(() => null)
          if (!atual || atual.versao <= minha.versao) return
          linhas.current.set(id, atual)
        }
        mandar({ tipo: 'atualizar', licitacoes: pacote() })
      })
      .subscribe()

    // Fechar a aba com alteração ainda na fila perderia o trabalho.
    function antesDeSair(e: BeforeUnloadEvent) {
      if (fila.current.size || salvando.current.size) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', antesDeSair)

    // O iframe pode ter carregado antes deste efeito: pede o "pronto" de novo.
    iniciar()

    return () => {
      window.removeEventListener('message', aoReceber)
      window.removeEventListener('beforeunload', antesDeSair)
      supabase.removeChannel(canal)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, carregandoPerm, podeVer])

  if (session === undefined || carregandoPerm) {
    return <p className="text-sm text-slate-400 text-center py-20">Carregando...</p>
  }
  if (!session) return <Login />
  if (!podeVer) {
    return (
      <div className="min-h-screen bg-[#F7F6F5] flex items-center justify-center">
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm py-12 px-8 text-center">
          <p className="text-3xl mb-2">🔒</p>
          <p className="text-sm text-slate-600">Seu perfil não tem acesso à Licitação.</p>
          <a href="/" className="text-xs text-indigo-700 hover:underline mt-2 inline-block">
            Voltar para a gestão de projetos
          </a>
        </div>
      </div>
    )
  }

  const rotulo = !perm.current.editar
    ? 'Somente leitura'
    : estado === 'salvando'
      ? 'Salvando...'
      : estado === 'pendente'
        ? 'Alteração a salvar...'
        : estado === 'erro'
          ? 'Sem conexão — tentando salvar'
          : salvoEm
            ? 'Salvo às ' + salvoEm.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
            : 'Tudo salvo'

  return (
    <div className="h-screen flex flex-col bg-[#F7F6F5]">
      <div className="h-7 shrink-0 bg-carvao-900 text-white/70 text-[11px] flex items-center gap-3 px-3">
        <span className="font-semibold text-white">BIM Fire · Licitação</span>
        <span
          className={
            estado === 'erro' ? 'text-rose-300' : estado === 'salvo' ? 'text-emerald-300' : 'text-amber-200'
          }
        >
          ● {rotulo}
        </span>
        {erro && <span className="text-rose-300 truncate">{erro}</span>}
      </div>
      <iframe
        ref={frame}
        src="/licitacao-app.html"
        title="Licitação"
        className="flex-1 w-full border-0"
      />
    </div>
  )
}
