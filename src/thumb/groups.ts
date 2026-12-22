import type { Layer, Project } from '../../scripts/create-video/thumbnail.js'
import { layerLabel } from './layerLabel'

// グループの名前。名前が無ければ「グループ」と中の層の数。
export function groupLabel(project: Project, id: string) {
  const name = project.groups?.find((g) => g.id === id)?.name
  return name || `グループ（${project.layers.filter((l) => l.group === id).length}）`
}

// キャンバスで選ぶときの単位：グループの層なら、そのグループの層の全部。
export function unitOf(project: Project, id: string) {
  const group = project.layers.find((l) => l.id === id)?.group
  return group ? project.layers.filter((l) => l.group === group).map((l) => l.id) : [id]
}

export function expandUnits(project: Project, ids: string[]) {
  const out: string[] = []
  for (const id of ids) {
    for (const unit of unitOf(project, id)) {
      if (!out.includes(unit)) {
        out.push(unit)
      }
    }
  }
  return out
}

// 選んでいるのがちょうど 1 つのグループの全部なら、その ID。
export function selectedGroup(project: Project, selection: string[]) {
  const group = project.layers.find((l) => l.id === selection[0])?.group
  if (!group) {
    return null
  }
  const members = project.layers.filter((l) => l.group === group).map((l) => l.id)
  return members.length === selection.length && members.every((id) => selection.includes(id)) ? group : null
}

// 写す・複製する層のうち、グループの一部だけのものはグループから外す（グループの全部なら、写しも 1 つのグループになる）。
export function stripPartialGroups(picked: Layer[], all: Layer[]): Layer[] {
  return picked.map((l) => {
    if (!l.group) {
      return l
    }
    const whole = all.filter((m) => m.group === l.group).every((m) => picked.some((p) => p.id === m.id))
    if (whole) {
      return l
    }
    const { group: _group, ...rest } = l
    void _group
    return rest as Layer
  })
}

// 履歴の 1 件の説明（前 → 後で何が変わったか）。
export function changeLabel(before: Project, after: Project) {
  const ids = (p: Project) => p.layers.map((l) => l.id)
  const added = after.layers.filter((l) => !before.layers.some((b) => b.id === l.id))
  const removed = before.layers.filter((l) => !after.layers.some((a) => a.id === l.id))
  const names = (list: Layer[]) => (list.length === 1 ? `「${layerLabel(list[0])}」` : `${list.length} 個`)
  if (added.length) {
    return `${names(added)}を足した`
  }
  if (removed.length) {
    return `${names(removed)}を消した`
  }
  if (before.layers.some((l) => l.group !== after.layers.find((a) => a.id === l.id)?.group)) {
    const grouped = (p: Project) => p.layers.filter((l) => l.group).length
    return grouped(after) > grouped(before)
      ? 'グループにした'
      : grouped(after) < grouped(before)
        ? 'グループを解いた'
        : 'グループを変えた'
  }
  if (ids(before).join() !== ids(after).join()) {
    return '重なり順を変えた'
  }
  const changed = after.layers.filter(
    (l) => JSON.stringify(l) !== JSON.stringify(before.layers.find((b) => b.id === l.id)),
  )
  if (changed.length) {
    return `${names(changed)}を変えた`
  }
  return JSON.stringify(before.groups ?? []) !== JSON.stringify(after.groups ?? []) ? 'グループの名前を変えた' : '変更'
}
