# SocialOrbit SaaS Platform

SocialOrbit is a fully functional, production-ready full-stack application built to seamlessly manage social media connectivity, post scheduling, multi-platform publishing, and data-driven user analytics.

## Tech Stack
* **Frontend**: Vanilla EJS templates mapped to modern dark-mode CSS (No bulky frameworks!).
* **Backend**: Node.js + Express.js.
* **Database / Auth / Storage**: Supabase (PostgreSQL with RLS, Supabase Auth SSR, Supabase Storage).
* **Social API Engine**: Zernio integrations handle the heavy-lifting of multi-platform OAuth 2.0 mapping and post publishing capabilities natively.

## Onboarding / Setup Instructions

If you are a new developer setting up this system on your local machine, strictly follow these steps:

### 1. Install Dependencies
Make sure you have Node > v18+ running on your system.
```bash
npm install
```

### 2. Environment Variables configuration
Do **NOT** commit your real keys. Create a copy of the `.env.example` file titled simply `.env` in the root of the directory:
```bash
cp .env.example .env
```
Supply your own keys into the `.env` file wrapper:
- **Supabase**: You must create your own Supabase project. Fill in the URL, the Anon Public Key, and importantly the Backend `SUPABASE_SERVICE_ROLE_KEY`. (The Service Role Key bypasses RLS and handles your automatic Cron-job queue background runner for scheduled posts).
- **Zernio**: Grab this from your developer settings at [Zernio.com](https://zernio.com). Make sure it has correct OAuth app mapping in zero-trust mode.

### 3. Database Schema setup (Supabase)
Navigate into your Supabase SQL editor and create the necessary tables. Make sure you enable **Row Level Security (RLS)**!

```sql
-- Create core User Posts table
CREATE TABLE posts (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users(id) not null,
  content text not null,
  platform text not null,
  status text not null, -- 'draft', 'scheduled', 'published'
  scheduled_at timestamp with time zone,
  created_at timestamp with time zone default now(),
  engagement integer default 0
);

-- Enable RLS
alter table posts enable row level security;
create policy "Users can only read their own posts" on posts for select using (auth.uid() = user_id);
create policy "Users can insert their own posts" on posts for insert with check (auth.uid() = user_id);
create policy "Users can manipulate their own posts" on posts for update using (auth.uid() = user_id);
create policy "Users can delete their own posts" on posts for delete using (auth.uid() = user_id);

-- Create Connected Accounts wrapper table
CREATE TABLE connected_accounts (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users(id) not null,
  platform text not null,
  zernio_account_id text not null,
  created_at timestamp with time zone default now(),
  unique(user_id, platform)
);

alter table connected_accounts enable row level security;
create policy "User owns their accounts" on connected_accounts for all using (auth.uid() = user_id);
```

### 3.5 Supabase Storage Setup
The application is 100% stateless and stores no files on your local hard drive. 
You must create a cloud storage bucket in your Supabase dashboard:
1. Navigate to **Storage** inside your Supabase project.
2. Click **New Bucket** and name it exactly `media`.
3. Check the box to make sure the bucket is **Public** (otherwise, the Zernio API cannot access your uploaded files when attempting to publish posts to external social media sites, and user avatar images will fail to load).


### 4. Running the Development Server
Execute the start script to boot the node backend instance.
```bash
npm run dev
```

# SocialOrbit SaaS Platform

SocialOrbit is a fully functional, production-ready full-stack application built to seamlessly manage social media connectivity, post scheduling, multi-platform publishing, and data-driven user analytics.

## Tech Stack
* **Frontend**: Vanilla EJS templates mapped to modern dark-mode CSS (No bulky frameworks!).
* **Backend**: Node.js + Express.js.
* **Database / Auth / Storage**: Supabase (PostgreSQL with RLS, Supabase Auth SSR, Supabase Storage).
* **Social API Engine**: Zernio integrations handle the heavy-lifting of multi-platform OAuth 2.0 mapping and post publishing capabilities natively.

## Onboarding / Setup Instructions

If you are a new developer setting up this system on your local machine, strictly follow these steps:

### 1. Install Dependencies
Make sure you have Node > v18+ running on your system.
```bash
npm install
```

### 2. Environment Variables configuration
Do **NOT** commit your real keys. Create a copy of the `.env.example` file titled simply `.env` in the root of the directory:
```bash
cp .env.example .env
```
Supply your own keys into the `.env` file wrapper:
- **Supabase**: You must create your own Supabase project. Fill in the URL, the Anon Public Key, and importantly the Backend `SUPABASE_SERVICE_ROLE_KEY`. (The Service Role Key bypasses RLS and handles your automatic Cron-job queue background runner for scheduled posts).
- **Zernio**: Grab this from your developer settings at [Zernio.com](https://zernio.com). Make sure it has correct OAuth app mapping in zero-trust mode.

### 3. Database Schema setup (Supabase)
Navigate into your Supabase SQL editor and create the necessary tables. Make sure you enable **Row Level Security (RLS)**!
```sql
-- Create core User Posts table
CREATE TABLE posts (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users(id) not null,
  content text not null,
  platform text not null,
  status text not null, -- 'draft', 'scheduled', 'published'
  scheduled_at timestamp with time zone,
  created_at timestamp with time zone default now(),
  engagement integer default 0
);

-- Enable RLS
alter table posts enable row level security;
create policy "Users can only read their own posts" on posts for select using (auth.uid() = user_id);
create policy "Users can insert their own posts" on posts for insert with check (auth.uid() = user_id);
create policy "Users can manipulate their own posts" on posts for update using (auth.uid() = user_id);
create policy "Users can delete their own posts" on posts for delete using (auth.uid() = user_id);

-- Create Connected Accounts wrapper table
CREATE TABLE connected_accounts (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users(id) not null,
  platform text not null,
  zernio_account_id text not null,
  created_at timestamp with time zone default now(),
  unique(user_id, platform)
);

alter table connected_accounts enable row level security;
create policy "User owns their accounts" on connected_accounts for all using (auth.uid() = user_id);
```

### 3.5 Supabase Storage Setup
The application is 100% stateless and stores no files on your local hard drive. 
You must create a cloud storage bucket in your Supabase dashboard:
1. Navigate to **Storage** inside your Supabase project.
2. Click **New Bucket** and name it exactly `media`.
3. Check the box to make sure the bucket is **Public** (otherwise, the Zernio API cannot access your uploaded files when attempting to publish posts to external social media sites, and user avatar images will fail to load).

### 4. Running the Development Server
Execute the start script to boot the node backend instance.
```bash
npm run dev
```
Your system will then boot perfectly on [http://localhost:3000](http://localhost:3000). Happy publishing!

