export default {
  name: 'hello-kubecube',
  inject: ['ui'],
  apply(ctx) {
    ctx.ui.place('floating', {
      id: 'hello-kubecube',
      order: 1000,
      mount(container) {
        const button = document.createElement('button')
        button.type = 'button'
        button.textContent = 'Hello KubeCube'
        button.style.cssText = [
          'border:1px solid var(--color-line)',
          'border-radius:var(--radius-md)',
          'padding:8px 12px',
          'background:var(--color-surface)',
          'color:var(--color-text)',
          'box-shadow:var(--shadow-pop)',
          'cursor:pointer',
        ].join(';')
        const disposeClick = () => button.remove()
        button.addEventListener('click', disposeClick)
        container.append(button)
        return () => {
          button.removeEventListener('click', disposeClick)
          button.remove()
        }
      },
    })
  },
}
