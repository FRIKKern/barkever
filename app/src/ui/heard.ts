const ID = 'heard'

export function heardRegion(doc: Document = document): HTMLElement {
  const there = doc.getElementById(ID)
  if (there) return there
  const region = doc.createElement('div')
  region.id = ID
  region.className = 'heard'
  region.setAttribute('role', 'alert')
  doc.body.append(region)
  return region
}

export function hear(text: string, doc: Document = document) {
  const line = doc.createElement('span')
  line.textContent = text
  heardRegion(doc).replaceChildren(line)
}
