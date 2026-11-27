# SmartTransit – AI-Powered Bus Journey Planner

SmartTransit is a smart public transportation journey-planning platform designed to help users explore bus routes, compare journeys, and understand estimated passenger demand using historical ticketing data.

## Features

- **Bus Journey Planner:** Search for journeys by selecting source and destination stops.
- **Route Information:** Explore available bus routes and journey options.
- **Interactive Map:** Visualize locations and bus journey routes.
- **Crowd Prediction:** Estimate passenger demand using historical ticketing data.
- **Route Comparison:** Compare available journey options.
- **Transport Data Integration:** Uses GTFS and electronic ticketing datasets for transport analysis.

**Note:** Crowd predictions are estimates based on historical ticketing demand, not confirmed live passenger occupancy.

## Technology Stack

- Frontend: Next.js, React, TypeScript
- Styling: Tailwind CSS
- Database: PostgreSQL
- ORM: Drizzle ORM
- Maps: Leaflet, React Leaflet
- Charts: Recharts

## Project Structure

```text
Smarttransit/
├── src/
│   ├── app/
│   ├── components/
│   ├── db/
│   └── lib/
├── db/
│   └── migrations/
├── docs/
├── uploads/          # Local datasets; not included in GitHub
├── package.json
├── package-lock.json
├── drizzle.config.ts
├── next.config.ts
└── README.md
```

## Prerequisites

Before running the project, install:

- Node.js and npm
- PostgreSQL database (local or cloud-hosted)
- Git

## Installation and Setup

### 1. Clone the repository

```bash
git clone https://github.com/manusree-07/Smarttransit.git
```

### 2. Open the project directory

```bash
cd Smarttransit
```

### 3. Install dependencies

```bash
npm install
```

### 4. Configure environment variables

Create a `.env.local` file in the project root.

Add your PostgreSQL connection string:

```env
DATABASE_URL=your_postgresql_connection_string
```

Replace the placeholder with your own valid database connection URL.

Never upload `.env` or `.env.local` files containing credentials to GitHub.

### 5. Configure the database

Make sure the PostgreSQL database is accessible and configured with the required schema and migrations.

The project uses Drizzle ORM and the configuration in `drizzle.config.ts`.

If the database is empty, apply the required migrations before running database-dependent features.

### 6. Start the development server

```bash
npm run dev
```

Open the application at:

http://localhost:3000

## Available Commands

| Command | Description |
|---|---|
| `npm install` | Install project dependencies |
| `npm run dev` | Start development server |
| `npm run build` | Build the application |
| `npm run start` | Start production server |
| `npm run typecheck` | Check TypeScript errors |
| `npm run lint` | Run ESLint |

## Dataset Information

SmartTransit uses transport datasets for route information and historical ticketing-demand analysis.

Large dataset ZIP and CSV files are not included in this GitHub repository.

Required datasets must be obtained separately and configured according to the project's data-import implementation.

## Important Notes

- Database credentials must be configured locally.
- Dataset files are excluded from GitHub to avoid uploading large files.
- Historical ticketing demand is used for estimated crowd prediction.
- Actual live GPS tracking and real-time passenger occupancy should not be assumed unless separately configured and implemented.

## Project Repository

GitHub: https://github.com/manusree-07/Smarttransit

---

**SmartTransit – Making Public Transportation Smarter.**
