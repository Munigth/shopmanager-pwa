# ShopManager

ShopManager est une application web progressive (PWA) de gestion de boutique. Elle fonctionne sans serveur de base de données : les produits, ventes et mouvements sont conservés dans le stockage local du navigateur utilisé.

## Fichiers de l’application

| Fichier | Rôle |
| --- | --- |
| `index.html` | Point d’entrée et structure de l’interface : navigation, accueil, zone de contenu, verrouillage PIN et fenêtres de dialogue. |
| `app.css` | Mise en forme responsive pour ordinateur et mobile, composants de l’application et règles d’impression des rapports. |
| `app.js` | Fonctionnalités : produits, panier et ventes, stock, rapports, PIN, reçus, sauvegarde JSON et exports CSV. |
| `manifest.webmanifest` | Métadonnées de la PWA utilisées par le navigateur pour l’installation, son nom, son icône et son affichage. |
| `service-worker.js` | Met en cache les fichiers de l’application pour permettre son ouverture hors ligne après une première visite. |
| `icon.svg` | Icône vectorielle simple de ShopManager, utilisée par le navigateur et la PWA. |
| `icons/` | Icônes PNG (192, 512 et maskable) exigées par Chrome pour installer l’application. |

## Publication gratuite avec GitHub Pages

GitHub Pages héberge gratuitement un site statique en HTTPS. Pour ce mode gratuit, le dépôt doit être public. Le code de l’application deviendra donc public, mais les données de boutique enregistrées dans le navigateur ne sont pas publiées.

1. Connectez-vous à [GitHub](https://github.com/) et créez un dépôt public, par exemple `shopmanager-pwa`.
2. À la racine du dépôt, téléversez les fichiers listés ci-dessus (dont le dossier `icons`). `index.html` doit être directement à la racine, pas dans un sous-dossier.
3. Validez l’envoi avec **Commit changes**.
4. Ouvrez **Settings → Pages**.
5. Dans **Build and deployment**, choisissez **Deploy from a branch**, la branche `main` et le dossier `/(root)`, puis cliquez sur **Save**.
6. Attendez la fin de la publication. L’adresse sera de la forme `https://VOTRE-PSEUDO.github.io/shopmanager-pwa/`.
7. Dans les réglages **Pages**, vérifiez que **Enforce HTTPS** est activé.

Il faut parfois attendre quelques minutes avant que le site soit disponible. Ouvrez son adresse HTTPS pour vérifier qu’elle affiche la page de configuration de ShopManager.

## Installation sur un téléphone

Ouvrez l’adresse HTTPS de GitHub Pages dans le navigateur du téléphone, puis installez l’application :

- **Android avec Chrome** : menu ⋮ → **Installer l’application** ou **Ajouter à l’écran d’accueil**.
- **iPhone avec Safari** : bouton **Partager** → **Sur l’écran d’accueil**.

Ouvrez ShopManager une première fois avec une connexion Internet afin que le navigateur mette ses fichiers en cache. L’application pourra ensuite s’ouvrir hors ligne sur cet appareil.

## Tester sur un ordinateur

Depuis le dossier parent qui contient `pwa_test`, lancez :

```powershell
python -m http.server 8000
```

Ouvrez ensuite <http://localhost:8000/pwa_test/>. `localhost` convient au test sur l’ordinateur, mais pour installer la PWA sur un téléphone ou utiliser la caméra, l’application doit être servie en HTTPS.

## Mettre à jour la version publiée

Téléversez les fichiers modifiés dans le dépôt et validez les changements. Lorsqu’une nouvelle version de l’application doit être diffusée, changez également la valeur de `CACHE_NAME` dans `service-worker.js` (par exemple de `shopmanager-v2` à `shopmanager-v3`). Cela permet au navigateur de remplacer les fichiers mis en cache.

## Données et limites de sécurité

- Les données restent dans le stockage du navigateur sur chaque appareil ; elles ne sont ni synchronisées ni envoyées à GitHub Pages.
- Les données locales ne sont pas chiffrées. Le PIN est un verrou d’interface, pas une protection contre l’accès direct aux données de l’appareil.
- Les sauvegardes JSON et exports CSV peuvent contenir des informations commerciales : ne les téléversez pas dans le dépôt public et conservez-les dans un emplacement protégé.
- Les photos des produits et le PIN ne sont pas inclus dans les exports CSV. Utilisez l’export JSON pour sauvegarder les données de l’application.
- Cette version n’a ni compte utilisateur, ni base de données distante, ni synchronisation entre appareils.
