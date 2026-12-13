/**
 * Actualizaciones de la app instalada (PWA). El service worker guarda la app
 * para que abra rápido; aquí se comprueba a menudo si hay una versión nueva
 * (al volver a la app y cada 30 minutos) y, si la hay, se recarga sola.
 */
import { registerSW } from 'virtual:pwa-register'

declare const __BUILD_TIME__: string
export const BUILD_TIME: string = typeof __BUILD_TIME__ === 'string' ? __BUILD_TIME__ : ''

let registration: ServiceWorkerRegistration | undefined

export function setupUpdates() {
  registerSW({
    immediate: true,
    onRegisteredSW(_url, r) {
      registration = r
      if (!r) return
      const check = () => { if (navigator.onLine) r.update().catch(() => undefined) }
      setInterval(check, 30 * 60_000)
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check() })
      window.addEventListener('focus', check)
    },
  })
}

/** Busca una versión nueva. Devuelve true si la hay (la app se recargará sola). */
export async function checkForUpdate(): Promise<boolean> {
  if (!registration) return false
  await registration.update()
  return !!(registration.installing || registration.waiting)
}

/** Último recurso: borra la copia guardada de la app y la vuelve a descargar. */
export async function forceReload() {
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations()) ?? []
    await Promise.all(regs.map((r) => r.unregister()))
    const keys = (await window.caches?.keys()) ?? []
    await Promise.all(keys.map((k) => caches.delete(k)))
  } finally {
    window.location.reload()
  }
}
