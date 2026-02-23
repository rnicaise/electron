# 🏇 Freejump Motion Lab

Application desktop Electron pour l'analyse synchronisée de données IMU (accéléromètre et gyroscope) avec vidéo. Conçue pour comparer les mesures de capteurs montés sur différentes positions (selle vs gilet) et identifier les différences de comportement.

![Electron](https://img.shields.io/badge/Electron-40.0.0-47848F?logo=electron)
![React](https://img.shields.io/badge/React-19.2.0-61DAFB?logo=react)
![Vite](https://img.shields.io/badge/Vite-7.2.4-646CFF?logo=vite)
![Plotly](https://img.shields.io/badge/Plotly.js-3.3.1-3F4F75?logo=plotly)

## ✨ Fonctionnalités

### 📊 Visualisation des données

- **Graphiques interactifs** d'accélération (ax, ay, az) et magnitude totale
- **Gyroscope** (gx, gy, gz) pour l'analyse des rotations
- **Synchronisation vidéo** : cliquer sur un graphique pour sauter à ce moment dans la vidéo
- **Contrôles de visibilité** : masquer/afficher chaque axe individuellement
- **Marqueur temporel** dynamique synchronisé avec la vidéo

### 🔄 Comparaison multi-capteurs

- **Chargement simultané de 2 CSV** (ex: saddle + vest)
- **Graphique de comparaison** : magnitudes superposées
- **Graphique de différence** : visualisation de l'écart entre les capteurs
- **Graphique de corrélation** : scatter plot avec ligne de référence y=x
- **Optimisations avancées** : interpolation binaire et sous-échantillonnage intelligent pour performances maximales

### ⏱️ Synchronisation avancée

- **Ajustement de l'offset vidéo** : par paliers de 0.1s ou 1s
- **Sauvegarde automatique** de l'offset dans un fichier JSON
- **Annotations temporelles** : marquer des moments clés avec des notes
- **Navigation rapide** : cliquer sur une annotation pour y accéder instantanément

### 📁 Formats supportés

- **CSV** : multiples formats de colonnes détectés automatiquement
  - Format AQTech : `dd/mm/yyyy`, `hh:mm:ss.ms`, colonnes IMU
  - Format timestamp : `timestamp_ms`, `acc_x_mg`, `gyro_x_mdps`, etc.
- **Vidéo** : tous formats supportés par Electron (MP4, MOV, WebM...)
- **Tri automatique** des données non ordonnées

## 🚀 Installation

### Prérequis

- Node.js 18+ et npm
- Python 3.10+ et pip

### Étapes

```bash
# Cloner le repository
git clone https://github.com/FreeJumpAC/electron.git
cd electron

# Installer les dépendances
npm install
npm run python:setup

# Lancer en mode développement
npm run electron:dev
```

## 📖 Utilisation

1. **Charger les données**
   - Cliquer sur "Charger CSV 1" pour le premier capteur (ex: selle)
   - Optionnel : "Charger CSV 2" pour le second capteur (ex: gilet)
   - "Charger une vidéo" pour la synchronisation

2. **Synchroniser**
   - Ajuster l'offset si la vidéo et les données ne sont pas alignées
   - Utiliser les boutons ± 1s ou ± 0.1s

3. **Annoter**
   - Taper une note dans la zone de texte
   - Cliquer sur "Ajouter" pour créer une annotation au temps actuel
   - Cliquer sur une annotation pour y retourner

4. **Analyser**
   - Avec 2 CSV : voir la comparaison, différence et corrélation
   - Cliquer sur un graphique pour naviguer dans le temps
   - Masquer/afficher les axes pour focus sur des données spécifiques

## 🏗️ Structure du projet

```
freejump-electron/
├── electron/
│   ├── main.cjs         # Process principal Electron
│   └── preload.cjs      # Script de préchargement (IPC)
├── python/
│   ├── stumpy_analyzer.py # Analyse matrix profile via STUMPY
│   └── requirements.txt   # Dépendances Python
├── src/
│   ├── App.jsx          # Composant principal
│   ├── App.css          # Styles de l'app
│   ├── main.jsx         # Point d'entrée React
│   └── index.css        # Styles globaux
├── data/                # Données de test (non versionnées)
├── public/              # Assets statiques
└── package.json         # Dépendances et scripts
```

## 🛠️ Technologies

- **[Electron](https://www.electronjs.org/)** - Framework desktop multi-plateforme
- **[React](https://react.dev/)** - Interface utilisateur
- **[Vite](https://vite.dev/)** - Build tool rapide
- **[Plotly.js](https://plotly.com/javascript/)** - Graphiques interactifs
- **[PapaParse](https://www.papaparse.com/)** - Parsing CSV
- **[Concurrently](https://github.com/open-cli-tools/concurrently)** - Gestion des processus dev

## 📜 Scripts disponibles

```bash
npm run dev              # Dev web uniquement (Vite)
npm run electron:dev     # Dev complet Electron + Vite
npm run build            # Build de production
npm run electron:preview # Prévisualisation du build
npm run python:setup     # Crée .venv + installe stumpy/numpy
npm run python:install   # Installe les dépendances Python (stumpy, numpy)
npm run lint             # Vérification ESLint
```

## 🔧 Configuration

### Electron IPC

Les APIs exposées dans `preload.cjs` :

- `openCsv()` - Ouvre un sélecteur de fichier CSV
- `openVideo()` - Ouvre un sélecteur de fichier vidéo
- `readFile(path)` - Lit un fichier texte
- `readJsonFile(path)` - Lit un fichier JSON
- `writeJsonFile(path, data)` - Écrit un fichier JSON
- `runStumpyAnalysis(payload)` - Lance une analyse matrix profile via Python/STUMPY

### Supabase : bibliothèque de motifs (pas/trot/galop)

Pour activer l'enregistrement cloud des motifs, créer la table suivante dans Supabase SQL Editor :

```sql
create table if not exists phase_motifs (
   id uuid primary key,
   phase_label text not null,
   motif_vector jsonb not null,
   window_size int not null,
   axis text not null,
   fmin double precision,
   fmax double precision,
   match_threshold double precision,
   source_rank int,
   source_distance double precision,
   occurrence_count int,
   source_sample text,
   metadata jsonb,
   created_at timestamptz default now()
);

alter table public.phase_motifs
   drop constraint if exists phase_motifs_axis_check;

alter table public.phase_motifs
   add constraint phase_motifs_axis_check
   check (axis in ('x', 'y', 'z', 'a'));
```

### Analyse Python (STUMPY)

Le bridge IPC appelle le script `python/stumpy_analyzer.py` et échange en JSON.

Exemple d'appel côté React :

```js
const result = await window.electronAPI.runStumpyAnalysis({
   series: values,
   windowSize: 80,
});

if (result.ok) {
   console.log(result.profile, result.motifIndex, result.motifDistance);
}
```

Payload accepté :

- `series` (liste de nombres) pour une self-join
- ou `left` et `right` (listes de nombres) pour une AB-join
- `windowSize` (entier, optionnel)

Variable d'environnement optionnelle :

- `FJ_PYTHON_BIN` pour forcer le binaire Python (ex: `python3.11`)

Sur macOS/Homebrew (PEP 668), privilégier `npm run python:setup`.

### Optimisations de performance

- **Interpolation binaire** O(n log n) au lieu de recherche linéaire O(n²)
- **Sous-échantillonnage intelligent** : max 2000 points pour les scatter plots
- **Mémoisation** via `useMemo` pour éviter les recalculs inutiles
- **Tri automatique** des timestamps non ordonnés

## 🤝 Contribution

Les contributions sont les bienvenues ! N'hésitez pas à ouvrir une issue ou une pull request.

## 📄 Licence

MIT

---

Développé avec ❤️ pour **FreeJump Activity Center**
