// Dev-only: make IndexedDB writes fail with QuotaExceededError, as on a full disk.
// Load it before the app starts (Playwright: page.addInitScript({path: 'app/scripts/standin-quota.js'})),
// or paste it into the DevTools console. The app never imports it. See CONTRIBUTING.md.
//   standinQuota()                 every put/add refuses
//   standinQuota(['notes', 'outbox'])  only those object stores refuse
//   standinQuota(false)            writes work again (for Try again)
// The choice is kept in sessionStorage, so it survives a reload in the same tab.
;(() => {
  const KEY = 'barkever.standin.quota'
  const storage = () => {
    try {
      return globalThis.sessionStorage
    } catch {
      return undefined
    }
  }
  let armed = null
  try {
    armed = JSON.parse(storage()?.getItem(KEY) ?? 'null')
  } catch {}
  const refuses = (store) => armed === true || (Array.isArray(armed) && armed.includes(store?.name))
  for (const method of ['put', 'add']) {
    const original = globalThis.IDBObjectStore?.prototype?.[method]
    if (!original) continue
    globalThis.IDBObjectStore.prototype[method] = function (...args) {
      if (refuses(this)) throw new DOMException('The current transaction exceeded its quota limitations. (forced by standin-quota.js)', 'QuotaExceededError')
      return original.apply(this, args)
    }
  }
  globalThis.standinQuota = (on = true) => {
    armed = on === true || Array.isArray(on) ? on : null
    try {
      if (armed) storage()?.setItem(KEY, JSON.stringify(armed))
      else storage()?.removeItem(KEY)
    } catch {}
    return armed
  }
})()
