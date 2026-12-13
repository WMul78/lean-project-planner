This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

De module **Tijdregistratie** staat op `/time-tracking`. Zie [de Nederlandse livezetinstructies](docs/tijdregistratie-live-zetten.md) voor de vereiste Supabase-migratie en publicatie via GitHub/Vercel. Voer de databasemigratie uit voordat je de frontend publiceert.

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

## Taakformulier en taakvoortgang publiceren

Voer vóór de frontend-deploy het volledige [SQL-script voor taakvoortgang](supabase/migrations/202612130002_task_progress.sql) uit in de Supabase SQL Editor. De migratie voegt een veld toe voor het afgeronde percentage en maakt de planningstotalen per project en taak beschikbaar. Bestaande taken met een expliciete afgerondmarkering blijven afgerond. Andere bestaande taken beginnen op 0% handmatige voortgang. De geplande uren blijven beschikbaar.

Test daarna de Vercel-preview. Voeg een taak met een schatting van 2 uur toe, plan 2 uur in de toekomst en stel de taakvoortgang in op 50%. Controleer dat de taak **100% ingepland** en **50% afgerond** toont, ook na herladen. Controleer ook dat afgeronde taken bij 100% worden verborgen als die optie aanstaat.
