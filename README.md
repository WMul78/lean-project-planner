This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

De module **Time Tracking** staat op `/time-tracking`. Zie [de Nederlandse livezetinstructies](docs/tijdregistratie-live-zetten.md) voor de vereiste Supabase-migratie en publicatie via GitHub/Vercel. Voer de databasemigratie uit voordat je de frontend publiceert.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Automatische taakvoortgang publiceren

Voer vóór de frontend-deploy het [SQL-script voor verstreken planning](supabase/migrations/202612130003_elapsed_task_planning.sql) uit in de Supabase SQL Editor. De voortgang wordt berekend uit de geplande uren op dagen vóór vandaag, in de tijdzone Europe/Amsterdam, gedeeld door de geschatte taakuren. De urenplanner bewaart datums per dag. Uren van vandaag tellen mee vanaf morgen. Handmatig ingevulde percentages worden bij deze berekening niet meer gebruikt.

Test de Vercel-preview met een taak van 4 uur. Plan 2 uur op een verstreken dag en 2 uur op een toekomstige dag. De taak hoort **100% scheduled** en **50% complete based on planned hours** te tonen. Uren van vandaag mogen het afgeronde percentage nog niet verhogen. Bij een taak zonder schatting staan wel de verstreken uren, maar is er geen percentage.
