# Tijdregistratie live zetten

De nieuwe pagina `/time-tracking` staat als **Tijdregistratie** in het desktopmenu en het mobiele menu. Je start en stopt je eigen werktijd, eventueel met een omschrijving. De timer blijft doorlopen als je de pagina sluit. Eén gebruiker kan één timer tegelijk hebben, over alle werkruimtes en apparaten heen.

Gestopte registraties staan in Supabase. Het overzicht toont totalen per dag, week (maandag–zondag), maand, kalenderkwartaal en jaar, met een uitsplitsing per dag en bladerbare registraties. Alle kalendergrenzen gebruiken Europe/Amsterdam, inclusief zomer- en wintertijd. Een lopende timer telt pas mee nadat hij is gestopt.

Iedere ingelogde gebruiker die lid is van een werkruimte kan eigen tijd registreren, ongeacht abonnement of rol. Andere gebruikers kunnen die tijd niet lezen of wijzigen. Deze module registreert algemene werktijd per werkruimte; de bestaande **Hours**-pagina en project-/taakvoortgang blijven apart.

## 1. Database bijwerken (eerst doen)

1. Open het Supabase-project dat door je bestaande Vercel-app wordt gebruikt.
2. Open **SQL Editor**, maak een nieuwe query en plak de **volledige inhoud** van `supabase/migrations/202612130001_work_sessions.sql`.
3. Klik **Run**. Het script maakt één tabel, één leespolicy, indexen en vier functies aan. Het past bestaande project- en urentabellen niet aan. Alles draait in één transactie; los eventuele foutmeldingen op voordat je de frontend publiceert.
4. Controleer in **Table Editor** of `work_sessions` bestaat en RLS aan staat. De tabel is aanvankelijk leeg.

Gebruik je een aparte Supabase-omgeving voor Vercel Preview? Voer hetzelfde script daar ook uit. SQL-bestanden op GitHub worden door Vercel niet automatisch op Supabase uitgevoerd. Na handmatige uitvoering via SQL Editor is geen Supabase CLI nodig. Het script kan opnieuw worden uitgevoerd zonder registraties te verwijderen.

Bronnen: [Supabase SQL Editor / tabellen](https://supabase.com/docs/guides/database/tables), [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security).

## 2. Lokaal controleren

Open een terminal in de appmap:

```powershell
cd 'C:\Data\Werkmap\Projecten\lean-project-planner\lean-todo'
npm ci
npm test
npm run build
npm run dev
```

Voer `npm run dev` uit nadat de build klaar is. Open `http://localhost:3000`, log in en kies **Tijdregistratie**. Je bestaande `.env.local` moet `NEXT_PUBLIC_SUPABASE_URL` en `NEXT_PUBLIC_SUPABASE_ANON_KEY` bevatten. Er zijn geen nieuwe omgevingsvariabelen nodig. Gebruik dezelfde bestaande variabelen op Vercel.

## 3. Via GitHub naar Vercel

De lokale repository gebruikt momenteel `main` en remote `origin` verwijst naar `https://github.com/WMul78/lean-project-planner.git`.

Je kunt eerst een preview maken:

```powershell
git switch -c feature/tijdregistratie
git add 'app/(app)/time-tracking/page.tsx' app/lib/timeTracking.ts app/components/TopNav.tsx supabase/migrations/202612130001_work_sessions.sql docs/tijdregistratie-live-zetten.md tests/timeTracking.test.cjs package.json README.md
git diff --cached --stat
git commit -m "Voeg tijdregistratie met timer en periodeoverzichten toe"
git push -u origin feature/tijdregistratie
```

Open GitHub en maak een pull request naar `main`. Controleer in het bestaande Vercel-project de preview en de buildlogs. Test de preview volgens stap 4. Merge daarna de pull request naar de ingestelde **Production Branch**. Controleer in Vercel welke branch dat is; als dat `main` is, triggert die merge normaal automatisch de productiebuild en publicatie op je bestaande domein.

Wijzig de bestaande Vercel Root Directory niet: de bestanden hierboven staan relatief aan de Git-repository in de lokale map `lean-todo`. Controleer bij problemen of automatische Git-deployments zijn ingeschakeld en of de bestaande Supabase-variabelen ook beschikbaar zijn voor Preview.

Bron: [Vercel GitHub-deployments](https://vercel.com/docs/git/vercel-for-github).

## 4. Controle na publicatie

1. Open **Tijdregistratie**, vul een omschrijving in en druk op **Start**.
2. Herlaad of sluit en heropen de app. De timer moet nog lopen.
3. Open dezelfde pagina in een tweede tabblad. Er mag geen tweede timer worden aangemaakt. Tabbladen vernieuwen hun status bij focus en elke 30 seconden zolang ze zichtbaar zijn.
4. Druk op **Stop**. De registratie moet in het overzicht verschijnen; de teller staat weer op nul.
5. Controleer Dag, Week, Maand, Kwartaal en Jaar en blader naar een vorige periode.
6. Log in als een andere gebruiker. Die mag jouw registraties niet zien.
7. Test ook het mobiele navigatiemenu. Zie je oude inhoud in de geïnstalleerde PWA, herlaad de app of sluit en heropen hem.

Als opslaan mislukt, staat er een foutmelding en kun je opnieuw proberen. Een herhaalde Stop bewaart dezelfde eindtijd. Na een onduidelijke netwerkfout kun je **Opnieuw laden** gebruiken om de opgeslagen timerstatus te controleren.

## Terugdraaien

Zet bij een frontendprobleem de vorige werkende deployment terug via Vercel. Laat `work_sessions` en de functies staan: ze beïnvloeden de bestaande app niet en zo blijven opgeslagen registraties behouden. Verwijder de tabel niet als er tijd in staat die je wilt bewaren.

## Uitgevoerde controles bij oplevering

De TypeScript-controle (`tsc --noEmit --incremental false`) en de vijf kalendertests slagen. De volledige productiebuild kon in de ontwikkelomgeving niet afronden doordat de bestaande Google Fonts-imports `fonts.googleapis.com` niet konden bereiken (`ENOTFOUND`). Controleer daarom de Vercel-buildlogs en voer de gebruikstest uit stap 4 uit. De migratie is voorbereid maar nog niet op een live Supabase-database uitgevoerd of getest.
