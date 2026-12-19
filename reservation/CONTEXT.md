# Stigey

Stigey est un head spa à dimension clinique : soins et massages du cuir chevelu,
moments de relaxation, et recommandations de produits personnalisées pour des
personnes ayant des problématiques de cuir chevelu. Dans **ce** contexte
(Réservation), la vente de produits est consultative (recommandation en soin), pas
en ligne. La vente en ligne existe, mais dans un **projet séparé** — la Boutique
(voir `../CONTEXT-MAP.md`).

## Language

**Prestation**:
Un soin réservable, défini par une durée et un prix (ex. « Diagnostic », 1h, 40 €),
ou par ses **Variantes** quand la durée et le prix dépendent d'un choix de la cliente.
Elle appartient toujours à une **Catégorie** et peut être **mise en avant**.
_Avoid_: Service, offre, produit

**Variante**:
Une déclinaison d'une Prestation, avec son propre nom, sa durée et son prix (ex.
« Coiffage » : « Tresses » 1 h 30 à 60 €, « Chignon » 1 h à 40 €). La cliente en
choisit exactement une ; elle **remplace** la durée et le prix de la Prestation, qui
n'en a alors plus en propre. Une Prestation a soit aucune Variante, soit au moins
deux. Une Variante se désactive, ne se supprime pas ; la Réservation en garde le nom
et le prix figés. Voir ADR-0010.
_Avoid_: Option, formule, déclinaison, supplément

**Catégorie**:
Un regroupement de Prestations que la praticienne crée, nomme et ordonne
(ex. « Soins du cuir chevelu », « Massages »). L'ordre des Catégories, puis celui
des Prestations dans chacune, est celui qu'elle a choisi et s'applique partout
(accueil, page Prestations, tunnel de réservation). Une Catégorie ne peut pas être
supprimée tant qu'elle contient des Prestations actives. Voir ADR-0008.
_Avoid_: Famille, rubrique, section, type de soin

**Mise en avant**:
Case cochée par la praticienne sur une Prestation pour la mettre en valeur sur le
site (carte rosée et mention « Coup de cœur »). Plusieurs Prestations peuvent être
mises en avant. Remplace l'ancien « badge » libre.
_Avoid_: Badge, promo, star, favori

**Promotion**:
Une réduction en pourcentage que la praticienne applique à une liste de
Prestations (toutes leurs Variantes), entre une date de début et une date de fin.
Les dates sont comparées au jour où l'on réserve ou achète, pas à la date du soin.
Sans **Code promo**, appliquée automatiquement aux Réservations et aux Cartes
cadeaux et affichée barrée sur le site ; prix arrondi à l'euro inférieur. Une
Prestation est dans au plus une Promotion automatique à une date donnée. Le prix
réduit est figé sur la Réservation ou la Carte, avec le prix initial. Distincte de
la Mise en avant. Voir ADR-0013.
_Avoid_: Promo, remise, réduction, soldes

**Code promo**:
Le code facultatif d'une Promotion (« NOEL20 », insensible à la casse). Avec un
code, la Promotion n'est pas affichée sur le site et ne s'applique que si on le
saisit (tunnel, Carte cadeau, admin). Plafond total facultatif, une fois par
client par défaut (même email ou même téléphone). Une Annulation rend
l'utilisation, un No-show la consomme. Pas de cumul : le meilleur pourcentage
entre le code et la Promotion automatique s'applique. Voir ADR-0016.
_Avoid_: Coupon, bon de réduction, voucher

**Questionnaire**:
Les questions qu'une Prestation pose à la cliente quand elle la réserve (ex.
« Longueur de vos cheveux », « Première visite ? »). Texte court, choix unique,
choix multiples ou oui/non ; chaque question est obligatoire ou non. Jamais de
question de santé (ADR-0005). Les réponses sont figées sur la Réservation et se
lisent dans l'admin, avec celles des Réservations précédentes du même email.
Voir ADR-0014.
_Avoid_: Formulaire de santé, intake, fiche, sondage

**Réservation**:
L'acte par lequel un client bloque un créneau horaire pour une prestation donnée.
Confirmée dès sa création (pas d'état « en attente » : aucun paiement en ligne).
Créée par le client sur le site, ou par la praticienne depuis l'admin (client
au téléphone ou au salon) : son **Origine** le dit. Créée par la praticienne,
l'email est facultatif (il faut au moins un email ou un téléphone, voir ADR-0012).
Peut être réglée par une **Carte cadeau** : elle est alors créée par la
praticienne depuis la carte.
Ses états : **Confirmée** → **Annulée**, ou (après le créneau) **Honorée** /
**No-show**.
_Avoid_: Rendez-vous, booking, RDV

**Ouverture du calendrier**:
Jusqu'où les clientes peuvent réserver en ligne, réglé par la praticienne en mois
(1, 2, 3, 6 ou 12 ; 3 par défaut). La limite est le dernier jour du mois
(mois en cours + N) : le 12 décembre avec 3 mois, jusqu'au 31 mars. Ne limite
pas la praticienne dans l'admin ; baisser le réglage ne touche pas les
Réservations déjà prises.
_Avoid_: Horizon, fenêtre de réservation, délai max

**Origine**:
D'où vient une Réservation : `site` (le client a réservé en ligne) ou `salon`
(la praticienne l'a saisie, y compris depuis une Carte cadeau). Sert à comparer
les taux de No-show selon l'origine (ADR-0002).
_Avoid_: Canal, source

**Honorée**:
État d'une Réservation dont le client s'est présenté. Marquée par la praticienne
après le créneau.
_Avoid_: Venue, présente, faite

**No-show**:
État d'une Réservation dont le client ne s'est pas présenté. Marquée par la
praticienne après le créneau. Tracée **dès le lancement** : c'est la donnée qui
prouvera (ou non) le coût des no-shows et déclenchera acompte/SMS (voir ADR-0002).
_Avoid_: Absence, lapin, oubli

**Diagnostic**:
Une prestation d'évaluation du cuir chevelu (exemple : 1h, 40 €).

**Praticienne**:
La personne qui réalise les soins. Une seule au lancement ; une réservation lui
est toujours rattachée pour permettre d'en ajouter d'autres plus tard.
_Avoid_: Coiffeuse, esthéticienne, employée

**Créneau**:
Une plage horaire réservable pour une prestation. **Résultat calculé à la volée**
(non stocké) : Disponibilité récurrente − Indisponibilités − Réservations
existantes, en ne gardant que les plages où la durée de la prestation tient
(battement inclus). Voir ADR-0006.
_Avoid_: Slot, plage, horaire

**Battement**:
Temps tampon configurable après une Réservation (remise en état de la cabine,
accueil), intégré au calcul des Créneaux. Réglé par la praticienne dans l'admin ;
0 par défaut.
_Avoid_: Pause, marge, buffer, transition

**Disponibilité récurrente**:
Le motif d'ouverture régulier que pose la praticienne (ex. « tous les mardis et
jeudis, 9 h–18 h »). Source positive d'où sont engendrés les Créneaux.
_Avoid_: Horaires, planning, agenda

**Indisponibilité**:
Une exception datée qui retire des Créneaux par-dessus la Disponibilité récurrente.
Concept unique, quelle que soit l'intention : « bloquer une journée » est une
Indisponibilité d'un jour, « congés » une Indisponibilité de plusieurs jours.
« Congés » n'est qu'un libellé d'UI, pas une entité distincte.
_Avoid_: Congés (comme entité), blocage, absence, fermeture

**Acompte**:
Somme versée à l'avance lors de la réservation pour garantir la venue et limiter
les no-shows. Pas en place au lancement, mais le système doit pouvoir l'accueillir.
_Avoid_: Arrhes, dépôt, caution

**Carte cadeau**:
Un soin offert : une Prestation (et sa Variante) payée d'avance par un acheteur
pour un bénéficiaire, au nom et au prix figés à l'achat. Achetée en ligne (seul
paiement en ligne du contexte), vendue au salon, ou commandée au salon et payée
par **Lien de paiement**. Identifiée par un numéro unique,
valable 6 mois (prolongeable). Le bénéficiaire appelle le salon ; la praticienne
crée la Réservation depuis la carte. Ses états : **Valide** → **Utilisée** /
**Remboursée** ; **Expirée** est calculé à partir de la date. Une Annulation de la
Réservation remet la carte à Valide ; un No-show la consomme. Voir ADR-0011.
_Avoid_: Bon cadeau (sauf sur le PDF imprimé), chèque cadeau, avoir, crédit

**Lien de paiement**:
Lien envoyé par email à l'acheteur d'une Carte cadeau commandée au salon, pour la
payer en ligne. Valable 30 jours, au prix figé à la commande. Tant qu'il n'est
pas payé, seule une commande existe : la carte (numéro, PDF) naît au paiement.
Voir ADR-0015.
_Avoid_: Lien Stripe, facture, acompte

**Email non délivré**:
Email envoyé à un client et refusé par sa messagerie (adresse inexistante,
filtre anti-spam). La praticienne est prévenue tant qu'il compte encore
(rendez-vous à venir, carte Valide), puis le renvoie ou le marque comme traité.
Voir ADR-0015.
_Avoid_: Bounce, rebond (dans l'UI), email en erreur

**Offrable**:
Case d'une Prestation qui permet de la vendre en Carte cadeau. Cochée par défaut.
_Avoid_: Cadeau, éligible

**Annulation**:
Libération d'un créneau déjà réservé. Le créneau redevient disponible.
_Avoid_: Suppression, désistement

**Report**:
Déplacement d'une réservation vers un autre créneau : techniquement une
annulation suivie d'une nouvelle réservation, traitée de façon atomique.
_Avoid_: Modification, changement, déplacement

**Recommandation produit**:
Conseil personnalisé d'un produit adapté au cuir chevelu, donné en soin. N'est
pas une vente en ligne : la vente vit dans le contexte Boutique (`../CONTEXT-MAP.md`).
_Avoid_: Vente, commande

**Fiche client**:
Le dossier de suivi clinique d'un client (antécédents, problématiques de cuir
chevelu, soins passés, recommandations). Contient de la donnée de santé. **Tenue
en réserve** : n'existe pas au lancement. La Réservation, elle, ne collecte
jamais de donnée de santé (voir ADR « pas de donnée de santé en ligne »).
_Avoid_: Dossier médical, fiche de suivi, historique client
