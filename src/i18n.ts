// Panel and board strings. Orca has no plugin i18n API, so the plugin ships its own tables:
// English by default, Russian included, more languages drop in as new entries.
// Status words are localized for display; the BMAD files themselves keep English statuses.

import type { TicketState, TicketType } from './protocol'

export type Lang = 'en' | 'ru'

export type Strings = {
  states: Record<TicketState, string>
  types: Record<TicketType, string>
  risks: Record<'low' | 'medium' | 'high', string>
  initiatives: string
  tree: string
  problems: string
  dependencies: string
  epicGate: string
  done: string
  backlog: string
  other: string
  noTickets: string
  noTicketsHint: string
  noInitiativeTickets: string
  loading: string
  errorTitle: string
  warning: string
  noWorkspace: string
  remoteWorkspace: string
  assignee: string
  risk: string
  hitl: string
  unknown: string
  drift: string
  blocked: string
  sbOpen: string
  sbBlocked: string
  refresh: string
  ready: string
  openBoard: string
  skillMenu: string
  launchFailed: string
  allEpics: string
  allTypes: string
  searchTitle: string
  hideClosed: string
  noMatchTitle: string
  noMatchHint: string
  loadingBoard: string
  noTicketsMatch: string
  deps: string
  depOpen: string
  depClosed: string
  epic: string
}

const EN: Strings = {
  states: {
    planned: 'planned',
    backlog: 'backlog',
    'in-progress': 'in-progress',
    review: 'review',
    done: 'done',
    dropped: 'dropped'
  },
  types: {
    story: 'story',
    spike: 'spike',
    bug: 'bug'
  },
  risks: {
    low: 'low',
    medium: 'medium',
    high: 'high'
  },
  initiatives: 'Initiative',
  tree: 'Tree',
  problems: 'Problems',
  dependencies: 'Dependencies',
  epicGate: 'epic gate',
  done: 'done',
  backlog: 'Backlog',
  skillMenu: 'Skill…',
  launchFailed: 'Launch failed',
  other: 'other',
  noTickets: 'No BMAD tickets found',
  noTicketsHint:
    'The workspace has no _bmad-output folder with tickets.toml files. Put one there, or point the BMAD output folder setting at the right folder.',
  noInitiativeTickets: 'No tickets in this initiative yet.',
  loading: 'Loading tickets',
  errorTitle: 'BMAD Tickets Viewer',
  warning: 'Heads up',
  noWorkspace: 'No focused workspace: open a workspace to see its BMAD tickets.',
  remoteWorkspace:
    'This workspace runs on a remote host; the viewer reads local files only.',
  assignee: 'assignee',
  risk: 'risk',
  hitl: 'hitl',
  unknown: 'unknown',
  drift: 'drift',
  blocked: 'blocked',
  sbOpen: 'open',
  sbBlocked: 'blocked',
  refresh: 'Refresh',
  ready: 'ready',
  openBoard: 'Open board',
  allEpics: 'All epics',
  allTypes: 'All types',
  searchTitle: 'Search title…',
  hideClosed: 'Hide done/dropped',
  noMatchTitle: 'Not a BMAD initiative breakdown',
  noMatchHint: 'Open a tickets.toml that lists the epics of a BMAD initiative to see its board.',
  loadingBoard: 'Loading board…',
  noTicketsMatch: 'No tickets match the filters.',
  deps: 'deps:',
  depOpen: 'still open',
  depClosed: 'closed',
  epic: 'Epic'
}

const RU: Strings = {
  states: {
    planned: 'план',
    backlog: 'бэклог',
    'in-progress': 'в работе',
    review: 'на проверке',
    done: 'готово',
    dropped: 'отменено'
  },
  types: {
    story: 'история',
    spike: 'спайк',
    bug: 'баг'
  },
  risks: {
    low: 'низкий',
    medium: 'средний',
    high: 'высокий'
  },
  initiatives: 'Инициатива',
  tree: 'Дерево',
  problems: 'Проблемы',
  dependencies: 'Зависимости',
  epicGate: 'гейт эпика',
  done: 'готово',
  backlog: 'Backlog',
  skillMenu: 'Скилл…',
  launchFailed: 'Не удалось запустить',
  other: 'другое',
  noTickets: 'Тикеты BMAD не найдены',
  noTicketsHint:
    'В воркспейсе нет папки _bmad-output с tickets.toml. Создайте её или укажите нужную папку в настройке «BMAD output folder».',
  noInitiativeTickets: 'В этой инициативе пока нет тикетов.',
  loading: 'Загружаю тикеты',
  errorTitle: 'BMAD Tickets Viewer',
  warning: 'Внимание',
  noWorkspace: 'Нет активного воркспейса: откройте воркспейс, чтобы видеть его тикеты BMAD.',
  remoteWorkspace:
    'Воркспейс работает на удалённом хосте; вьюер читает только локальные файлы.',
  assignee: 'исполнитель',
  risk: 'риск',
  hitl: 'hitl',
  unknown: 'unknown',
  drift: 'дрейф',
  blocked: 'заблокирован',
  sbOpen: 'открыто',
  sbBlocked: 'заблокировано',
  refresh: 'Обновить',
  ready: 'готов',
  openBoard: 'Открыть борд',
  allEpics: 'Все эпики',
  allTypes: 'Все типы',
  searchTitle: 'Поиск по названию…',
  hideClosed: 'Скрыть готовые и отменённые',
  noMatchTitle: 'Это не разбивка BMAD-инициативы',
  noMatchHint: 'Откройте tickets.toml, где перечислены эпики BMAD-инициативы, чтобы увидеть её борд.',
  loadingBoard: 'Загружаю борд…',
  noTicketsMatch: 'Под фильтры ничего не попало.',
  deps: 'зависимости:',
  depOpen: 'ещё открыта',
  depClosed: 'закрыта',
  epic: 'Эпик'
}

const TABLES: Record<Lang, Strings> = { en: EN, ru: RU }

/** The `language` setting: `auto` follows Orca's UI language, `en` and `ru` pin one. */
export function resolveLang(setting: unknown, locale: string): Lang {
  if (setting === 'en' || setting === 'ru') return setting
  return locale.toLowerCase().startsWith('ru') ? 'ru' : 'en'
}

export function strings(lang: Lang): Strings {
  return TABLES[lang]
}
