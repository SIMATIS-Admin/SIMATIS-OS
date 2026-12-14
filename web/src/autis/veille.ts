export type ProtectionVeille = 'active' | 'indisponible' | 'arriere-plan';

// Le navigateur relâche le verrou dès que le document est caché : le redemander au retour.
export class VeilleAutis {
  private verrou: WakeLockSentinel | null = null;
  private actif = false;
  private demande = false;
  constructor(private notifier: (etat: ProtectionVeille) => void) {}
  private changement = () => {
    void this.acquerir();
  };
  async activer() {
    this.actif = true;
    document.addEventListener('visibilitychange', this.changement);
    await this.acquerir();
  }
  private async acquerir() {
    if (!this.actif || this.demande || this.verrou) return;
    if (document.visibilityState === 'hidden') {
      this.notifier('arriere-plan');
      return;
    }
    if (!navigator.wakeLock) {
      this.notifier('indisponible');
      return;
    }
    this.demande = true;
    try {
      const verrou = await navigator.wakeLock.request('screen');
      if (!this.actif) {
        await verrou.release();
        return;
      }
      this.verrou = verrou;
      this.notifier('active');
      verrou.addEventListener('release', () => {
        if (this.verrou !== verrou) return;
        this.verrou = null;
        if (this.actif)
          this.notifier(document.visibilityState === 'hidden' ? 'arriere-plan' : 'indisponible');
      });
    } catch {
      if (this.actif) this.notifier('indisponible');
    } finally {
      this.demande = false;
    }
  }
  async relacher() {
    this.actif = false;
    document.removeEventListener('visibilitychange', this.changement);
    const verrou = this.verrou;
    this.verrou = null;
    await verrou?.release().catch(() => undefined);
  }
}
