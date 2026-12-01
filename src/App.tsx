import { useEffect, useMemo, useState } from 'react'
import { supabase } from './lib/supabase'
import { useSessao } from './lib/sessao'
import { useLembrado } from './lib/lembrar'
import { changeProjectStatus } from './lib/statusSync'
import { AVISO_TRAVA } from './lib/arquivosCliente'
import { nomeDoUsuario, type DadosPendencia } from './lib/pendencias'
import { alertarCorrecao, comemorarConclusao } from './lib/celebracao'
import type { Project } from './types'
import { CATEGORIAS } from './types'
import BandeiraBrasil from './components/BandeiraBrasil'
import Login from './components/Login'
import NovaSenha from './components/NovaSenha'
import Board from './components/Board'
import ListView from './components/ListView'
import Dashboard from './components/Dashboard'
import ProjectModal from './components/ProjectModal'
import PdfExportModal from './components/PdfExportModal'
import PdfExportAllModal from './components/PdfExportAllModal'
import GanttGlobal from './components/GanttGlobal'
import ReportsView from './components/ReportsView'
import AvisoAtrasadas from './components/AvisoAtrasadas'
import AvisoAprovacoes from './components/AvisoAprovacoes'
import TeamCostsView from './components/TeamCostsView'
import FinanceReportView from './components/FinanceReportView'
import ProducaoPorHoraView from './components/ProducaoPorHoraView'
import FluxoCaixaView from './components/FluxoCaixaView'
import PermissionsView from './components/PermissionsView'
import RenovacoesView from './components/RenovacoesView'
import CadastrosView from './components/CadastrosView'
import { useFichas } from './lib/fichas'
import { usePermissoes } from './lib/permissoes'
import { LOGO_BIM_FIRE_JPEG } from './lib/logoBimFire'
import AgendaView from './components/AgendaView'
import FeedView from './components/FeedView'
import MoodView from './components/MoodView'
import ActivitiesReport from './components/ActivitiesReport'
import MinhasHorasView from './components/MinhasHorasView'
import PendencyDialog from './components/PendencyDialog'
import CelebrationSettings from './components/CelebrationSettings'
import type { MonthRef } from './lib/month'
import { addMonths, dateInMonth, mesDeHoje, monthLabel } from './lib/month'

type ViewMode =
  | 'kanban'
  | 'lista'
  | 'dashboard'
  | 'gantt'
  | 'relatorio'
  | 'agenda'
  | 'feed'
  | 'humor'
  | 'atividades'
  | 'horas'
  | 'custos'
  | 'financeiro'
  | 'produtividade'
  | 'fluxo'
  | 'permissoes'
  | 'renovacoes'
  | 'cadastros'

/**
 * Permissão exigida por visão. As que não estão aqui são abertas a todo mundo.
 *
 * Existe porque a visão em que a pessoa estava fica guardada: se ela perdeu a
 * permissão desde a última vez, precisa cair no Kanban em vez de abrir numa
 * tela que o banco vai recusar.
 */
const PERMISSAO_DA_VISAO: Partial<Record<ViewMode, string>> = {
  dashboard: 'dashboard.ver',
  gantt: 'tarefas.ver',
  agenda: 'tarefas.ver',
  humor: 'humor.ver',
  cadastros: 'cadastros.ver',
  relatorio: 'relatorios.ver',
  financeiro: 'fin.relatorio.ver',
  produtividade: 'fin.relatorio.ver',
  fluxo: 'fin.contrato.ver',
  custos: 'fin.salarios.ver',
  permissoes: 'permissoes.gerenciar',
}

/**
 * O link de recuperação chega com `type=recovery` na URL. O supabase-js
 * consome esse pedaço da URL assim que é criado, muitas vezes antes de o
 * React assinar o onAuthStateChange — por isso o evento PASSWORD_RECOVERY
 * sozinho não é confiável. Lemos a URL na carga do módulo e guardamos.
 */
const CHEGOU_PARA_TROCAR_SENHA = (() => {
  if (typeof window === 'undefined') return false
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  const query = new URLSearchParams(window.location.search)
  return hash.get('type') === 'recovery' || query.get('type') === 'recovery'
})()

export default function App() {
  // Chegou pelo link de recuperação: antes de entrar, define a senha nova.
  // Também dá para abrir pelo botão "Trocar senha" no cabeçalho.
  const [redefinindoSenha, setRedefinindoSenha] = useState(CHEGOU_PARA_TROCAR_SENHA)
  const session = useSessao(() => setRedefinindoSenha(true))
  const [nome, setNome] = useState<string>('')
  const [projects, setProjects] = useState<Project[]>([])
  // Cliente e parceiro de cada projeto: o quadro e a lista mostram de quem é.
  const fichas = useFichas()
  const [loading, setLoading] = useState(true)
  // Categoria e visão ficam guardadas: se a aba for descartada pelo navegador
  // (celular em segundo plano faz isso), voltar tem que ser voltar ao mesmo
  // lugar, e não ao Kanban do começo.
  const [categoria, setCategoria] = useLembrado<string>('categoria', CATEGORIAS[0])
  // Os filtros ficam guardados junto com a categoria e a visao. Na reuniao a
  // equipe passa os projetos filtrados; salvar um cartao e cair na lista
  // inteira de novo fazia perder o lugar toda vez.
  const [responsavelFiltro, setResponsavelFiltro] = useLembrado<string>('filtro-responsavel', '')
  const [busca, setBusca] = useLembrado<string>('filtro-busca', '')
  // Data de entrada do projeto (data_inicio), de/ate.
  const [entradaDe, setEntradaDe] = useLembrado<string>('filtro-entrada-de', '')
  const [entradaAte, setEntradaAte] = useLembrado<string>('filtro-entrada-ate', '')
  const temFiltroDeEntrada = !!entradaDe || !!entradaAte
  const temAlgumFiltro = !!responsavelFiltro || !!busca || temFiltroDeEntrada

  function limparFiltros() {
    setResponsavelFiltro('')
    setBusca('')
    setEntradaDe('')
    setEntradaAte('')
  }
  const [modalProject, setModalProject] = useState<Project | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [isNew, setIsNew] = useState(false)
  const [viewMode, setViewMode] = useLembrado<ViewMode>('visao', 'kanban')
  // Custo da equipe é do ADM; a aba nem aparece para os demais.
  // A navegação segue a permissão, não mais o papel fixo.
  const { pode, carregando: carregandoPerm } = usePermissoes()
  // O aviso de atrasadas espera a comemoração das aprovações terminar.
  const [comemoracaoPassou, setComemoracaoPassou] = useState(false)
  const [pdfModalOpen, setPdfModalOpen] = useState(false)
  const [pdfAllModalOpen, setPdfAllModalOpen] = useState(false)
  const [month, setMonth] = useState<MonthRef>(mesDeHoje())
  const [dragOverCategoria, setDragOverCategoria] = useState<string | null>(null)
  // No Kanban, permite ver projetos de todos os meses (trabalho em andamento
  // nao se encerra na virada do mes).
  // Trabalho em andamento atravessa a virada do mês, então a visão padrão
  // é a de todos os meses; o filtro mensal continua a um clique.
  const [verTodosMeses, setVerTodosMeses] = useLembrado('todos-os-meses', true)
  // Projeto que está indo para Pendente e precisa de justificativa.
  const [pedirPendencia, setPedirPendencia] = useState<{ projeto: Project; status: string } | null>(null)

  // A visão guardada pode ser de quem perdeu a permissão desde a última vez.
  useEffect(() => {
    if (carregandoPerm) return
    const exigida = PERMISSAO_DA_VISAO[viewMode]
    if (exigida && !pode(exigida)) setViewMode('kanban')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode, carregandoPerm])

  useEffect(() => {
    if (!session) return
    const meta = session.user.user_metadata as any
    setNome(meta?.nome || session.user.email?.split('@')[0] || '')
    fetchProjects()
    // Registra a abertura do sistema. A funcao ignora repeticao dentro da
    // mesma hora, entao recarregar a pagina nao infla a contagem.
    supabase.rpc('registrar_acesso', { p_dispositivo: navigator.userAgent }).then(() => {})

    const channel = supabase
      .channel('projects-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'projects' }, () => {
        // Atualização vinda de outra pessoa: troca os dados por baixo, sem
        // apagar a tela de quem está no meio de alguma coisa.
        fetchProjects(true)
      })
      .subscribe()
    return () => {
      supabase.removeChannel(channel)
    }
  }, [session])

  /**
   * `silencioso` recarrega sem mostrar "Carregando...".
   *
   * A tela em branco só faz sentido na primeira carga, quando não há nada para
   * mostrar. Depois disso, apagar tudo para redesenhar igual é o que dá a
   * sensação de perder o lugar.
   */
  async function fetchProjects(silencioso = false) {
    if (!silencioso) setLoading(true)
    const { data } = await supabase.from('projects').select('*').order('numero', { ascending: true })
    setProjects((data as Project[]) || [])
    setLoading(false)
  }

  const responsaveis = useMemo(() => {
    const set = new Set(projects.map((p) => p.responsavel).filter(Boolean) as string[])
    return Array.from(set).sort()
  }, [projects])

  const projectsDoMes = useMemo(() => {
    return projects.filter((p) => dateInMonth(p.data_inicio, month))
  }, [projects, month])

  function passaNosFiltros(p: Project): boolean {
    if (categoria && p.categoria !== categoria) return false
    return passaSemCategoria(p)
  }

  function passaSemCategoria(p: Project): boolean {
    if (responsavelFiltro && p.responsavel !== responsavelFiltro) return false
    // Data de entrada: comparacao direta do texto ISO, que ja vem ordenado.
    if (entradaDe && (!p.data_inicio || p.data_inicio < entradaDe)) return false
    if (entradaAte && (!p.data_inicio || p.data_inicio > entradaAte)) return false
    if (busca) {
      // Procurar por "ELIAS" tem que achar os projetos dele, e não só o
      // projeto que por acaso se chama ELIAS.
      const t = busca.toLowerCase()
      const f = fichas.get(p.id)
      const alvo = [p.nome, f?.cliente, f?.parceiro].filter(Boolean).join(' ').toLowerCase()
      if (!alvo.includes(t)) return false
    }
    return true
  }

  /**
   * Os PDFs recebem todos os projetos, sem cortar por mês de início.
   *
   * Cortar por `data_inicio` deixava de fora justamente o que o relatório
   * precisa mostrar: o projeto que começou em junho e continua andando. Quem
   * decide o que entra é o próprio modal, pela movimentação do mês.
   */
  const paraPdfDaCategoria = useMemo(
    () => projects.filter(passaNosFiltros),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projects, categoria, responsavelFiltro, busca, entradaDe, entradaAte, fichas]
  )
  const paraPdfDeTodasCategorias = useMemo(
    () => projects.filter(passaSemCategoria),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projects, responsavelFiltro, busca, entradaDe, entradaAte, fichas]
  )

  // Lista e relatórios continuam agrupados por mês.
  const filtered = useMemo(
    () => projectsDoMes.filter(passaNosFiltros),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projectsDoMes, categoria, responsavelFiltro, busca, entradaDe, entradaAte, fichas]
  )

  /**
   * Kanban e Lista podem ignorar o mês: um projeto iniciado em junho continua
   * em andamento hoje e precisa aparecer no quadro de trabalho.
   */
  const filteredTodosMeses = useMemo(
    () => (verTodosMeses || temFiltroDeEntrada ? projects.filter(passaNosFiltros) : filtered),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [verTodosMeses, temFiltroDeEntrada, projects, filtered, categoria, responsavelFiltro, busca, entradaDe, entradaAte, fichas]
  )

  // O botão "Todos os meses" vale para o quadro e para a lista.
  const aceitaTodosMeses = viewMode === 'kanban' || viewMode === 'lista'

  // Os contadores do topo seguem o que está de fato na tela.
  const listaVisivel = aceitaTodosMeses ? filteredTodosMeses : filtered

  // Para o Gantt global não faz sentido restringir ao mês selecionado (é uma
  // visão de linha do tempo), então aplica os outros filtros sobre todos os projetos.
  const stats = useMemo(() => {
    const atrasados = listaVisivel.filter((p) => p.prazo_categoria === 'ATRASADO').length
    const essaSemana = listaVisivel.filter((p) => p.prazo_categoria === 'ESSA SEMANA').length
    return { total: listaVisivel.length, atrasados, essaSemana }
  }, [listaVisivel])

  function openNew() {
    setModalProject(null)
    setIsNew(true)
    setModalOpen(true)
  }

  /** Abre o cartão a partir de telas que só conhecem o id (tarefas, relatórios). */
  function openEditById(projectId: string) {
    const p = projects.find((x) => x.id === projectId)
    if (p) openEdit(p)
  }

  function openEdit(p: Project) {
    setModalProject(p)
    setIsNew(false)
    setModalOpen(true)
  }

  function closeModal() {
    setModalOpen(false)
    setModalProject(null)
  }

  function handleSaved() {
    closeModal()
    // Silencioso de proposito: a tela de "Carregando..." desmontava a lista e
    // dava a sensacao de que o filtro tinha sumido.
    fetchProjects(true)
  }

  /**
   * Move o projeto para outra categoria arrastando o cartão sobre a aba.
   * "PROJETOS FINALIZADOS" fica de fora: o projeto vai para lá sozinho
   * quando o status muda para Concluído.
   */
  async function handleDropCategoria(projectId: string, novaCategoria: string) {
    const projeto = projects.find((p) => p.id === projectId)
    if (!projeto || projeto.categoria === novaCategoria) return
    try {
      const { error } = await supabase
        .from('projects')
        .update({ categoria: novaCategoria })
        .eq('id', projectId)
      if (error) throw error
      fetchProjects()
    } catch (err: any) {
      alert(err.message || 'Erro ao mover o projeto de categoria.')
    }
  }

  async function handleDropCard(projectId: string, status: string, pendencia?: DadosPendencia) {
    const projeto = projects.find((p) => p.id === projectId)
    if (!projeto || projeto.status === status) return
    try {
      const result = await changeProjectStatus(projectId, status, {
        statusAnterior: projeto.status,
        pendencia: pendencia
          ? { ...pendencia, responsavel: await nomeDoUsuario() }
          : undefined,
      })

      if (!result.ok) {
        if (result.reason === 'arquivos_cliente') {
          alert(AVISO_TRAVA[result.detalhe])
          return
        }
        if (result.reason === 'justificativa_pendencia') {
          // Abre o diálogo e refaz a mudança com a justificativa preenchida.
          setPedirPendencia({ projeto, status })
          return
        }
        alert(
          `Não é possível concluir "${projeto.nome}" ainda: faltam dados ou anexos obrigatórios. ` +
            'Abra o cartão do projeto para ver o que está pendente.'
        )
        return
      }
      setPedirPendencia(null)
      if (status === 'Concluído') comemorarConclusao()
      else if (status === 'CORREÇÃO') alertarCorrecao(projeto.nome)
      fetchProjects()
    } catch (err: any) {
      alert(err.message || 'Erro ao mover o projeto.')
    }
  }

  if (session === undefined) {
    return <div className="min-h-screen flex items-center justify-center text-slate-400 text-sm">Carregando...</div>
  }

  if (!session) {
    return <Login />
  }

  // Quem não tem projetos.ver não tem nada que fazer no quadro. Antes esta
  // página abria para qualquer pessoa logada e a permissão só escondia botão;
  // agora o RLS também barra os dados, e aqui a pessoa recebe uma porta em vez
  // de uma tela vazia sem explicação.
  if (!carregandoPerm && !pode('projetos.ver')) {
    return <SemAcessoAosProjetos pode={pode} />
  }
  if (redefinindoSenha) {
    return (
      <NovaSenha
        onPronto={() => setRedefinindoSenha(false)}
        // Vindo do link do e-mail não há para onde cancelar: a senha precisa
        // ser definida. Aberto pelo botão, dá para desistir.
        onCancelar={CHEGOU_PARA_TROCAR_SENHA ? undefined : () => setRedefinindoSenha(false)}
      />
    )
  }

  return (
    <div className="min-h-screen">
      {/* Barra escura com a logo: dá âncora à marca e separa o comando
          (identidade, criar, sair) do conteúdo de trabalho logo abaixo. */}
      <header className="bg-carvao-900 sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 py-2.5 flex items-center gap-3">
          <img
            src={LOGO_BIM_FIRE_JPEG}
            alt="BIM Fire"
            className="w-9 h-9 rounded-lg object-cover shrink-0"
          />
          <BandeiraBrasil />
          <div className="min-w-0">
            <h1 className="text-sm font-semibold text-white leading-tight">
              Gestão de Projetos
            </h1>
            <p className="text-[11px] text-white/50 leading-tight">
              BIM Fire · olá, {nome}
            </p>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              onClick={openNew}
              className="bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium px-3.5 py-1.5 rounded-lg shadow-sm transition"
            >
              + Novo projeto
            </button>

            <div className="hidden md:flex items-center gap-1">
              <button
                onClick={() => setPdfModalOpen(true)}
                className="text-[13px] text-white/70 hover:text-white hover:bg-white/10 px-2.5 py-1.5 rounded-lg transition"
              >
                PDF
              </button>
              <button
                onClick={() => setPdfAllModalOpen(true)}
                className="text-[13px] text-white/70 hover:text-white hover:bg-white/10 px-2.5 py-1.5 rounded-lg transition"
              >
                PDFs em lote
              </button>
            </div>

            <CelebrationSettings />

            <button
              onClick={() => setRedefinindoSenha(true)}
              className="text-[13px] text-white/60 hover:text-white hover:bg-white/10 px-2.5 py-1.5 rounded-lg transition"
              title="Definir uma nova senha para a sua conta"
            >
              Senha
            </button>
            <button
              onClick={() => supabase.auth.signOut()}
              className="text-[13px] text-white/60 hover:text-white hover:bg-white/10 px-2.5 py-1.5 rounded-lg transition"
            >
              Sair
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 py-5">
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg px-1 py-1">
            <button
              onClick={() => setMonth((m) => addMonths(m, -1))}
              className="w-7 h-7 flex items-center justify-center text-slate-500 hover:bg-slate-100 rounded-md"
              title="Mês anterior"
            >
              ‹
            </button>
            <span
              className={`text-xs font-semibold px-2 min-w-[110px] text-center ${
                verTodosMeses && aceitaTodosMeses ? 'text-slate-300 line-through' : 'text-slate-700'
              }`}
            >
              {monthLabel(month)}
            </span>
            <button
              onClick={() => setMonth((m) => addMonths(m, 1))}
              className="w-7 h-7 flex items-center justify-center text-slate-500 hover:bg-slate-100 rounded-md"
              title="Próximo mês"
            >
              ›
            </button>
          </div>

          {/* O trabalho em andamento não termina na virada do mês */}
          {aceitaTodosMeses && (
            <button
              onClick={() => setVerTodosMeses((v) => !v)}
              className={`text-xs font-medium px-3 py-1.5 rounded-lg border transition ${
                verTodosMeses
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'
              }`}
              title="Mostra os projetos desta categoria de todos os meses, não só do mês selecionado"
            >
              Todos os meses
            </button>
          )}

          <div className="flex gap-1 bg-white border border-slate-200 rounded-lg p-1">
            {CATEGORIAS.map((c) => {
              // Só as duas primeiras aceitam cartão arrastado; a de finalizados
              // é preenchida automaticamente ao concluir o projeto.
              const aceitaSolta = viewMode === 'kanban' && c !== 'PROJETOS FINALIZADOS'
              const arrastandoSobre = dragOverCategoria === c
              return (
                <button
                  key={c}
                  onClick={() => setCategoria(c)}
                  onDragOver={(e) => {
                    if (!aceitaSolta) return
                    e.preventDefault()
                    setDragOverCategoria(c)
                  }}
                  onDragLeave={() => setDragOverCategoria((v) => (v === c ? null : v))}
                  onDrop={(e) => {
                    if (!aceitaSolta) return
                    e.preventDefault()
                    setDragOverCategoria(null)
                    const projectId = e.dataTransfer.getData('text/plain')
                    if (projectId) handleDropCategoria(projectId, c)
                  }}
                  className={`text-xs font-medium px-3 py-1.5 rounded-md transition ${
                    arrastandoSobre
                      ? 'bg-indigo-100 text-indigo-700 ring-2 ring-indigo-400'
                      : categoria === c
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-500 hover:bg-slate-100'
                  }`}
                  title={aceitaSolta ? 'Arraste um cartão até aqui para mover de categoria' : undefined}
                >
                  {c}
                </button>
              )
            })}
          </div>

          <select
            value={responsavelFiltro}
            onChange={(e) => setResponsavelFiltro(e.target.value)}
            className="text-sm border border-slate-300 rounded-lg px-3 py-1.5 bg-white"
          >
            <option value="">Todos os responsáveis</option>
            {responsaveis.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>

          <input
            placeholder="Buscar projeto..."
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            className="text-sm border border-slate-300 rounded-lg px-3 py-1.5 bg-white flex-1 min-w-[160px] max-w-xs"
          />

          <label className="flex items-center gap-1 text-xs text-slate-500">
            entrada de
            <input
              type="date"
              value={entradaDe}
              onChange={(e) => setEntradaDe(e.target.value)}
              className="text-xs border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
            />
            ate
            <input
              type="date"
              value={entradaAte}
              onChange={(e) => setEntradaAte(e.target.value)}
              className="text-xs border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
            />
          </label>

          {temAlgumFiltro && (
            <button
              onClick={limparFiltros}
              className="text-xs text-indigo-600 hover:underline"
              title="Os filtros ficam guardados ate voce limpar"
            >
              limpar filtros
            </button>
          )}

          <div className="flex gap-1 bg-white border border-slate-200 rounded-lg p-1">
            {(
              [
                ['kanban', 'Kanban'],
                ['lista', 'Lista'],
                ...(pode('dashboard.ver')
                  ? ([['dashboard', 'Dashboard']] as [ViewMode, string][])
                  : []),
                ...(pode('tarefas.ver')
                  ? ([
                      ['gantt', 'Gantt'],
                      ['agenda', 'Tarefas e agenda'],
                    ] as [ViewMode, string][])
                  : []),
                ['feed', 'Feed'],
                ...(pode('humor.ver') ? ([['humor', 'Humor da equipe']] as [ViewMode, string][]) : []),
                ['atividades', 'Atividades'],
                ['horas', 'Minhas horas'],
                ['renovacoes', 'Renovações'],
                ...(pode('cadastros.ver')
                  ? ([['cadastros', 'Clientes e parceiros']] as [ViewMode, string][])
                  : []),
                ...(pode('relatorios.ver')
                  ? ([['relatorio', 'Relatório']] as [ViewMode, string][])
                  : []),
                ...(pode('fin.relatorio.ver')
                  ? ([['financeiro', 'Financeiro']] as [ViewMode, string][])
                  : []),
                ...(pode('fin.relatorio.ver')
                  ? ([['produtividade', 'Produção por hora']] as [ViewMode, string][])
                  : []),
                ...(pode('fin.contrato.ver')
                  ? ([['fluxo', 'Fluxo de caixa']] as [ViewMode, string][])
                  : []),
                ...(pode('fin.salarios.ver')
                  ? ([['custos', 'Custo da equipe']] as [ViewMode, string][])
                  : []),
                ...(pode('permissoes.gerenciar')
                  ? ([['permissoes', 'Permissões']] as [ViewMode, string][])
                  : []),
              ] as [ViewMode, string][]
            ).map(([mode, label]) => (
              <button
                key={mode}
                onClick={() => setViewMode(mode)}
                className={`text-xs font-medium px-3 py-1.5 rounded-md transition ${
                  viewMode === mode
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700'
                }`}
              >
                {label}
              </button>
            ))}

            {/* O ponto tem endereço próprio, então é link e não botão de visão:
                abre numa aba separada e continua funcionando se a pessoa
                deixar essa aba fixa no navegador o dia inteiro. */}
            {pode('comercial.ver') && (
              <a
                href="/comercial"
                target="_blank"
                rel="noopener"
                className="text-xs font-medium px-3 py-1.5 rounded-md transition text-slate-500 hover:bg-slate-100 hover:text-slate-700 flex items-center gap-1"
                title="Comercial — abre em uma nova página"
              >
                Comercial <span className="text-[9px] text-slate-400">↗</span>
              </a>
            )}
            {pode('mef.ver') && (
              <a
                href="/mef"
                target="_blank"
                rel="noopener"
                className="text-xs font-medium px-3 py-1.5 rounded-md transition text-slate-500 hover:bg-slate-100 hover:text-slate-700 flex items-center gap-1"
                title="MEF — instalação e manutenção, abre em uma nova página"
              >
                MEF <span className="text-[9px] text-slate-400">↗</span>
              </a>
            )}
            {pode('senappen.ver') && (
              <a
                href="/senappen"
                target="_blank"
                rel="noopener"
                className="text-xs font-medium px-3 py-1.5 rounded-md transition text-slate-500 hover:bg-slate-100 hover:text-slate-700 flex items-center gap-1"
                title="Checklist SENAPPEN — abre em uma nova página"
              >
                SENAPPEN <span className="text-[9px] text-slate-400">↗</span>
              </a>
            )}
            {pode('licitacao.ver') && (
              <a
                href="/licitacao"
                target="_blank"
                rel="noopener"
                className="text-xs font-medium px-3 py-1.5 rounded-md transition text-slate-500 hover:bg-slate-100 hover:text-slate-700 flex items-center gap-1"
                title="Licitação — empenhos, separações, NFCe e orçamentos; abre em uma nova página"
              >
                Licitação <span className="text-[9px] text-slate-400">↗</span>
              </a>
            )}
            <a
              href="/ponto"
              target="_blank"
              rel="noopener"
              className="text-xs font-medium px-3 py-1.5 rounded-md transition text-slate-500 hover:bg-slate-100 hover:text-slate-700 flex items-center gap-1"
              title="Cartão ponto — abre em uma nova página"
            >
              Ponto <span className="text-[9px] text-slate-400">↗</span>
            </a>
          </div>

          <div className="flex gap-2 ml-auto text-xs">
            <span className="bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-slate-600">
              Total: <b>{stats.total}</b>
            </span>
            <span className="bg-red-50 border border-red-200 rounded-lg px-3 py-1.5 text-red-600">
              Atrasados: <b>{stats.atrasados}</b>
            </span>
            <span className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5 text-amber-600">
              Essa semana: <b>{stats.essaSemana}</b>
            </span>
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-slate-400 text-center py-10">Carregando projetos...</p>
        ) : viewMode === 'kanban' ? (
          <Board
            projects={filteredTodosMeses}
            mostrarMes={verTodosMeses}
            onCardClick={openEdit}
            onDropCard={handleDropCard}
            colunas={categoria === 'PROJETOS FINALIZADOS' ? ['Concluído'] : undefined}
            fichas={fichas}
          />
        ) : viewMode === 'lista' ? (
          <ListView
            projects={filteredTodosMeses}
            mostrarMes={verTodosMeses}
            onRowClick={openEdit}
            onBulkUpdated={fetchProjects}
            fichas={fichas}
          />
        ) : viewMode === 'dashboard' ? (
          // O Dashboard recebe tudo e aplica os próprios filtros de status e mês.
          <Dashboard projects={projects} month={month} />
        ) : viewMode === 'gantt' ? (
          <GanttGlobal projects={projects} onProjectClick={openEdit} />
        ) : viewMode === 'humor' ? (
          <MoodView />
        ) : viewMode === 'feed' ? (
          <FeedView responsavelFiltro={responsavelFiltro} onProjectClick={openEditById} />
        ) : viewMode === 'agenda' ? (
          <AgendaView
            responsaveis={responsaveis}
            responsavelFiltro={responsavelFiltro}
            projetos={projects}
            onProjectClick={openEditById}
          />
        ) : viewMode === 'cadastros' ? (
          <CadastrosView onProjectClick={openEditById} />
        ) : viewMode === 'renovacoes' ? (
          <RenovacoesView onProjectClick={openEditById} />
        ) : viewMode === 'permissoes' ? (
          <PermissionsView />
        ) : viewMode === 'fluxo' ? (
          <FluxoCaixaView onProjectClick={openEditById} />
        ) : viewMode === 'financeiro' ? (
          <FinanceReportView onProjectClick={openEditById} />
        ) : viewMode === 'produtividade' ? (
          <ProducaoPorHoraView />
        ) : viewMode === 'custos' ? (
          <TeamCostsView />
        ) : viewMode === 'atividades' ? (
          <ActivitiesReport />
        ) : viewMode === 'horas' ? (
          <MinhasHorasView />
        ) : (
          <ReportsView onProjectClick={openEditById} />
        )}
      </div>

      {/* Elogio antes da cobrança: quem aprovou nesta semana ganha o confete
          primeiro, e só depois entra o aviso de tarefas atrasadas. */}
      <AvisoAprovacoes onFim={() => setComemoracaoPassou(true)} />

      {/* Cobrança das tarefas vencidas, uma vez por abertura do sistema. */}
      {comemoracaoPassou && <AvisoAtrasadas onVerRelatorio={() => setViewMode('relatorio')} />}

      {pdfModalOpen && (
        <PdfExportModal
          categoria={categoria}
          projects={paraPdfDaCategoria}
          month={month}
          onClose={() => setPdfModalOpen(false)}
        />
      )}

      {pdfAllModalOpen && (
        <PdfExportAllModal
          projects={paraPdfDeTodasCategorias}
          month={month}
          onClose={() => setPdfAllModalOpen(false)}
        />
      )}

      {pedirPendencia && (
        <PendencyDialog
          titulo={pedirPendencia.projeto.nome}
          onCancelar={() => setPedirPendencia(null)}
          onConfirmar={(dados) =>
            handleDropCard(pedirPendencia.projeto.id, pedirPendencia.status, dados)
          }
        />
      )}

      {modalOpen && (
        <ProjectModal
          project={modalProject}
          isNew={isNew}
          responsaveis={responsaveis}
          month={month}
          onClose={closeModal}
          onSaved={handleSaved}
          onDeleted={handleSaved}
          onProjectClick={openEditById}
        />
      )}
    </div>
  )
}

/**
 * Porta para quem não trabalha com projetos.
 *
 * Em vez de um quadro vazio sem explicação, mostra o que a pessoa realmente
 * pode abrir. O Felipe da MEF cai aqui e vai direto para o lugar dele.
 */
function SemAcessoAosProjetos({ pode }: { pode: (codigo: string) => boolean }) {
  const portas: [string, string][] = []
  if (pode('mef.ver')) portas.push(['/mef', 'MEF — instalação e manutenção'])
  if (pode('comercial.ver')) portas.push(['/comercial', 'Comercial'])
  if (pode('licitacao.ver')) portas.push(['/licitacao', 'Licitação'])
  portas.push(['/ponto', 'Cartão ponto'])

  return (
    <div className="min-h-screen bg-[#F7F6F5] flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl shadow-sm py-10 px-8 text-center max-w-sm">
        <p className="text-3xl mb-2">🔒</p>
        <p className="text-sm text-slate-600">
          Seu perfil não tem acesso à gestão de projetos.
        </p>
        <div className="mt-4 space-y-2">
          {portas.map((p) => (
            <a
              key={p[0]}
              href={p[0]}
              className="block text-xs font-medium px-3 py-2 rounded-lg border border-slate-200 text-slate-700 hover:border-indigo-300 hover:text-indigo-700"
            >
              {p[1]}
            </a>
          ))}
        </div>
        <button
          onClick={() => supabase.auth.signOut()}
          className="text-[11px] text-slate-400 hover:text-slate-600 mt-4"
        >
          Sair
        </button>
      </div>
    </div>
  )
}
