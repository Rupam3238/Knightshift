# Knightshift

A shared Pomodoro room built with Next.js and Firebase Realtime Database. Sign in with Google to access the shared timer, settings, notes, task list, and chat.

## Run locally

1. Install Node.js 20.9 or later and run `npm install`.
2. Create a Firebase project and register a web app.
3. Enable **Google** in Firebase Authentication's sign-in providers. Create a Realtime Database.
4. Copy `.env.example` to `.env.local` and fill in the web app configuration values. Use the Realtime Database URL shown in the Firebase console for `NEXT_PUBLIC_FIREBASE_DATABASE_URL`.
5. Apply the rules in `database.rules.json` in the Firebase Realtime Database Rules tab, or deploy them with the Firebase CLI using `firebase deploy --only database`.
6. Run `npm run dev`, then open `http://localhost:3000`.

The room is readable and writable by signed-in users. Each user may read shared profile data but can only change their own profile. The room data is public to authenticated users, so do not store private information in it.

Google's display name and photo are used for a new profile. Users can change either from the profile button; the custom profile is saved in Realtime Database.

## Deploy

Set the same `NEXT_PUBLIC_FIREBASE_*` values in the deployment environment, enable Google sign-in, configure the Firebase Realtime Database rules, and deploy the Next.js app. The Firebase web configuration is public by design; access is controlled by Authentication and the Realtime Database rules.

Countdowns use the shared UTC end time and update locally. Room changes are reconciled through Firebase transactions, so concurrent users do not overwrite each other's timer actions.
