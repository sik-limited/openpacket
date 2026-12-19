export type RenderFailure = { kind: string; value: string }

/** Shared by script-enabled frames and the parent's script-free inline editor. */
export async function prepareMedia(doc: Document, view: Window, waitForUser = true, waitForPaint = true) {
  const failures: RenderFailure[] = []
  const mark = (kind: string, value: unknown) => failures.push({ kind, value: String(value || kind) })
  const bounded = async (value: unknown) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        Promise.resolve(value),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Render readiness timed out')), 12000)
        })
      ])
    } finally {
      clearTimeout(timer)
    }
  }
  const waitFor = (target: EventTarget, success: string, failure: string) =>
    new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>
      const done = (error?: Error) => {
        clearTimeout(timer)
        target.removeEventListener(success, onSuccess)
        target.removeEventListener(failure, onFailure)
        error ? reject(error) : resolve()
      }
      const onSuccess = () => done()
      const onFailure = () => done(new Error('Media load failed'))
      target.addEventListener(success, onSuccess, { once: true })
      target.addEventListener(failure, onFailure, { once: true })
      timer = setTimeout(() => done(new Error('Media load timed out')), 8000)
    })
  const prepareVideo = async (video: HTMLVideoElement) => {
    if (!video.currentSrc && !video.getAttribute('src') && !video.querySelector('source[src]')) return
    const value = video.getAttribute('data-frame')
    const time = value === null || value.trim() === '' ? 0 : Number(value)
    if (!Number.isFinite(time) || time < 0) throw new Error('Invalid data-frame')
    video.pause()
    video.preload = 'auto'
    if (video.readyState < 1) {
      const ready = waitFor(video, 'loadedmetadata', 'error')
      video.load()
      await ready
    }
    if (Number.isFinite(video.duration) && time > video.duration)
      throw new Error('data-frame exceeds video duration')
    if (Math.abs(video.currentTime - time) > 0.001) {
      const sought = waitFor(video, 'seeked', 'error')
      video.currentTime = time
      await sought
    }
    if (video.readyState < 2) await waitFor(video, 'loadeddata', 'error')
    video.pause()
  }
  try {
    if (waitForUser) await bounded((view as Window & { portfolioReady?: Promise<unknown> }).portfolioReady)
    await bounded(doc.fonts.ready)
    for (const font of doc.fonts) if (font.status === 'error') mark('font', font.family)
    await Promise.all(
      [...doc.images].map(async (image) => {
        try {
          await image.decode()
        } catch {
          const src = image.getAttribute('src') || ''
          mark('image', /^(?:data:|blob:|http:\/\/render\.invalid\/)/i.test(src) ? 'image' : src.slice(0, 120) || 'image')
        }
      })
    )
    await Promise.all(
      [...doc.querySelectorAll('video')].map(async (video) => {
        try {
          await prepareVideo(video)
        } catch (error) {
          mark('video', error instanceof Error ? error.message : error)
        }
      })
    )
    for (const animation of doc.getAnimations()) {
      try {
        animation.pause()
        animation.currentTime = 0
      } catch {
        /* Unsupported animations may remain live. */
      }
    }
    // Pixel capture needs a painted frame. The script-free editor can attach
    // handlers as soon as fonts, images and video frames are ready.
    if (waitForPaint) {
      await new Promise<void>((done) =>
        view.requestAnimationFrame(() => view.requestAnimationFrame(() => done()))
      )
    }
  } catch (error) {
    mark('script', error instanceof Error ? error.message : error)
  }
  return { ok: failures.length === 0, failures }
}

// The function is self-contained: the exact same media preparation runs in sandboxed frames.
export const renderRuntime = `(() => {
  const errors = [];
  window.addEventListener('error', event => { if (event.target === window) errors.push({kind:'script',value:String(event.message || 'Script error')}); });
  window.addEventListener('unhandledrejection', event => errors.push({kind:'script',value:String(event.reason?.message || event.reason || 'Script error')}));
  window.__portfolioRenderReady = new Promise(resolve => {
    window.addEventListener('load', async () => {
      const result = await (${prepareMedia.toString()})(document, window);
      result.failures.push(...errors);
      result.ok = result.failures.length === 0;
      if (window.parent !== window) window.parent.postMessage({type:'openpacket-render', result}, '*');
      resolve(result);
    }, {once:true});
  });
})();`
