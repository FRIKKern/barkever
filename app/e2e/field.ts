import type {Page} from '@playwright/test'

type Form = {getByLabel(label: string, options: {exact: boolean}): Pick<ReturnType<Page['getByLabel']>, 'fill'>}

// A field that can't be filled is reported by its label alone.
export async function fillField(page: Form, label: string, value: string) {
  const filled = await page.getByLabel(label, {exact: true}).fill(value).then(() => true, () => false)
  if (!filled) throw new Error(`could not fill the ${label} field`)
}
