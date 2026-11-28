/**
 * The browser tab's title: what is open, then the site's name. A bookmark, a history entry and a
 * shared link then say where they lead ("北岳 · 日本百名山 · My map") and not the site's name alone.
 */
import type { Data } from './data.ts';
import { t } from './i18n.ts';
import { activityName, nameIn, prefectureName, routeName } from './names.tsx';
import type { Lang, Page, Selection } from './store.ts';

const PAGE_TITLES: Record<Exclude<Page, 'map'>, string> = {
  stats: 'Statistics',
  goals: 'Goals',
  repeats: 'Repeats',
  compare: 'Compare',
};

export const titleOf = (
  data: Data,
  state: { page: Page; list: string; selection: Selection | null },
  lang: Lang,
): string => {
  const site = data.meta.site.title;
  const parts: string[] = [];
  if (state.page !== 'map') parts.push(t(PAGE_TITLES[state.page]));
  else {
    const { selection } = state;
    const list = data.listById.get(selection?.kind === 'item' ? selection.list : state.list);
    if (selection?.kind === 'item') {
      const item = list?.items.find((entry) => entry.id === selection.id);
      if (item) parts.push(nameIn(item.name, lang));
    } else if (selection?.kind === 'activity') {
      const activity = data.activityById.get(selection.id);
      if (activity) parts.push(activityName(activity));
    } else if (selection?.kind === 'prefecture')
      parts.push(prefectureName(data, selection.code, lang));
    else if (selection?.kind === 'route') {
      const route = data.routeById.get(selection.id);
      if (route) parts.push(routeName(route, lang));
    }
    // The list is part of where you are when it is the list that is open, or one of its items.
    if (list && (!selection || selection.kind === 'item')) parts.push(nameIn(list.title, lang));
  }
  return [...parts.filter(Boolean), site].join(' · ');
};
