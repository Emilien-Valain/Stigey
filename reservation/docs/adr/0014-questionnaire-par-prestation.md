# Questionnaire par Prestation : des questions non médicales, réponses figées

La praticienne veut préparer certains soins en posant quelques questions à la
réservation (longueur des cheveux, première visite, comment la cliente a connu
Stigey…). Chaque Prestation peut donc avoir un **Questionnaire**.

L'ADR-0005 (pas de donnée de santé en ligne) **reste en vigueur** : le
Questionnaire n'est pas un questionnaire d'intake clinique. Celui-ci reste
reporté avec la Fiche client.

## Décisions

- **Un Questionnaire par Prestation**, édité dans sa fiche admin, commun à
  toutes ses Variantes. Aucune question = pas de Questionnaire, sans interrupteur
  en plus.
- **Quatre types de question** : texte court (200 caractères au plus), choix
  unique, choix multiples, oui/non. Pas de texte long, pas d'option « Autre
  (précisez) », pas de pièce jointe, pas de texte d'aide par question : chaque
  champ libre est un endroit où une cliente peut écrire une information de santé.
- **Un avertissement visible** au-dessus des questions : « Ne renseignez aucune
  information de santé ici ». C'est le garde-fou que l'ADR-0005 prévoyait pour un
  futur champ libre.
- **« Obligatoire » se règle question par question.** Imposé sur le site, en base
  (`figer_reponses`). Quand la praticienne saisit la Réservation (salon, Carte
  cadeau), tout le Questionnaire est facultatif et elle peut le remplir.
- **Les questions se remplissent dans le tunnel**, à l'étape des coordonnées,
  avant la confirmation. Pas de lien envoyé après coup : il serait souvent
  ignoré, et une réponse obligatoire ne pourrait plus être imposée.
- **Réponses figées sur la Réservation** (`reservations.reponses`) : libellé de la
  question, type et valeur, au moment de la réservation. Modifier ou retirer une
  question ensuite ne réécrit rien. Une question retirée se désactive, comme une
  Variante.
- **Les réponses ne partent dans aucun email**, ni la confirmation ni la
  notification à la praticienne. On les consulte dans le détail de la
  Réservation, dans l'admin.
- **Réponses précédentes du même email** : le détail d'une Réservation montre les
  réponses des autres Réservations faites avec la même adresse (casse ignorée).
  **Dans l'admin seulement** : sur le site, n'importe qui pourrait taper l'email
  d'une autre personne et lire ses réponses. Une Réservation saisie sans email
  (ADR-0012) n'a pas de réponses précédentes.
- **Conservation** : les réponses vivent aussi longtemps que leur Réservation.

## Options écartées

- **Questions de santé avec consentement explicite** : reviendrait à sortir la
  Fiche client de réserve (article 9 RGPD, ADR-0005). Chantier séparé.
- **Bibliothèque de questionnaires réutilisables** entre Prestations : plus de
  configuration pour un besoin qui n'est pas apparu. On ajoutera « dupliquer
  depuis une autre Prestation » si besoin.
- **Préremplir le tunnel avec les réponses d'une visite précédente** : il
  faudrait identifier la cliente sur le site public, ce qui fuirait les réponses
  de quiconque dont on connaît l'email.

## Point ouvert

Aucune Réservation n'est supprimée aujourd'hui, donc les réponses sont gardées
sans limite de durée. Une durée de conservation RGPD des Réservations reste à
décider ; elle s'appliquera aux réponses avec elles.
