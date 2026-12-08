import type {Block as PortableBlock, CoreBlockRenderer, PortableDocProps} from '@portable-doc/react'
import {itemsOf, nestedLists, type Block, type Inline, type Item} from '../lib/model'

function noteInlines(content: Inline[], depth = 0): Inline[] {
  if (depth >= 100) return content
  return content.map((node) => {
    if (!node || typeof node !== 'object' || !('children' in node)) return node
    return {...node, children: Array.isArray(node.children) ? noteInlines(node.children, depth + 1) : []}
  })
}

function noteItem(item: Item, depth: number): Item {
  if (Array.isArray(item)) return noteInlines(item)
  if (!item || typeof item !== 'object') return item
  return {
    ...item,
    content: Array.isArray(item.content) ? noteInlines(item.content) : undefined,
    children: nestedLists(item).map((child) => noteBlock(child, depth + 1)),
  }
}

function noteBlock(block: Block, depth = 0): Block {
  if (!block || typeof block !== 'object' || depth >= 100) return block
  const content = Array.isArray(block.content) ? noteInlines(block.content) : block.content
  const items = block.type === 'list' ? itemsOf(block).map((item) => noteItem(item, depth)) : block.items
  return {...block, content, items}
}

const checklist: CoreBlockRenderer = (block, _ctx, renderDefault) => {
  const html = renderDefault()
  if (block.task !== true) return html
  const items = itemsOf(block as Block)
  let depth = 0
  let index = 0
  return html.replace(/<(\/?)(?:ul|ol)\b[^>]*>|<li><span>/g, (tag, close: string | undefined) => {
    if (close === '') return ++depth === 1 ? '<ul class="tasks">' : tag
    if (close === '/') return --depth === 0 ? '</ul>' : tag
    if (depth !== 1) return tag
    const item = items[index++]
    const done = item && typeof item === 'object' && !Array.isArray(item) && item.checked === true
    return `<li${done ? ' class="done"' : ''}><span class="cb" aria-hidden="true"></span><span class="li-t">`
  })
}

function blockAttributes(block: PortableBlock) {
  if (block.type === 'list' && block.task === true && typeof block.id === 'string') return {'data-bp-id': block.id}
  if (block.type === 'code' && typeof block.lang === 'string' && block.lang) return {'data-lang': block.lang}
}

const blockOverrides: PortableDocProps['blockOverrides'] = {
  list: checklist,
  paragraph: (block, _ctx, renderDefault) => renderDefault() || (typeof block.id === 'string' ? '<p></p>' : ''),
  image: (block, _ctx, renderDefault) => {
    const safe = typeof block.src === 'string' && /^https?:\/\//i.test(block.src)
    return renderDefault().replace(/^<img src="[^"]*"/, safe ? '$& loading="lazy"' : '<img loading="lazy"')
  },
}

export function noteDocumentProps(blocks: Block[] | null | undefined, attributes?: PortableDocProps['blockAttributes']): PortableDocProps {
  const value = Array.isArray(blocks) ? blocks.map((block) => noteBlock(block)) : []
  return {value, className: 'blocks', blockOverrides, blockAttributes: attributes ? (block) => ({...blockAttributes(block), ...attributes(block)}) : blockAttributes}
}
