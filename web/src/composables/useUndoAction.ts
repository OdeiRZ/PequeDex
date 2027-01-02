import { useI18n } from 'vue-i18n'
import { useBabiesStore } from '@/stores/babies'
import { useToastStore, type ToastAction } from '@/stores/toast'

/** El botón "Deshacer" del aviso que sale al borrar algo. `run` lo vuelve a apuntar y
 * `errorMessage` traduce el fallo, si lo hay. */
export function useUndoAction(errorMessage: (error: unknown) => string) {
  const { t } = useI18n()
  const babies = useBabiesStore()
  const toast = useToastStore()

  return (run: () => Promise<unknown>): ToastAction => {
    const babyId = babies.current?.id
    return {
      label: t('dashboard.undo.action'),
      run: async () => {
        // Se cambió de bebé con el aviso en pantalla: no se apunta al que no es.
        if (babies.current?.id !== babyId) return
        try {
          await run()
          toast.show(t('dashboard.undo.done'))
        } catch (error) {
          toast.show(errorMessage(error), 'error')
        }
      },
    }
  }
}
