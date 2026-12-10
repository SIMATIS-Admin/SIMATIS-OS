// Le plan ouvert (tableau éditable) est construit à la tâche suivante ; l'accueil n'a besoin que de
// ce point d'entrée.
export function PlanVue(_props: {
  slug: string;
  id: string;
  onRetour: () => void;
  onTitre?: ((titre: string | null) => void) | undefined;
}) {
  return <div className="panel empty">Chargement…</div>;
}
