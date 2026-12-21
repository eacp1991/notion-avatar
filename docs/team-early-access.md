# Team avatar pilot

This experiment measures interest in one-time team packs at estimated prices of USD 9.99 for five people or USD 19.99 for fifteen. The portraits use existing individual examples. No batch processing, billing, email delivery or photo upload is part of this page.

## Preview

The default is a read-only example email. The page simulates the confirmation locally. The API returns 404 before accessing Supabase. Vercel previews always use this mode. Leave TEAM_WAITLIST_ENABLED unset for the demo.

## Going live

When approved, apply the team_waitlist migration to the target Supabase project with pg_cron enabled. Verify grants and the cleanup schedule. Use the existing server-only Supabase service role and set TEAM_WAITLIST_ENABLED=true only in the approved environment. Rebuild before sharing the page. To stop new registrations unset the flag and redeploy. Keep the cleanup job running. Process withdrawal requests promptly through the existing privacy contact.

## Reading results

Use team_offer_view (half visible), team_offer_click, team_page_view, team_plan_select and team_waitlist_submit. Segment by team_source (home, pricing, result, direct), language and team_size. GA events are optional. Exclude preview traffic. Submits include repeat requests to avoid revealing membership. The table counts unique normalized email addresses and keeps first attribution. These are unverified expressions of interest. They do not confirm a purchase.

Review after two to four weeks and report denominators. Compare unique registrations to unique visitors on the landing page for each source, noting consent and analytics blocking. Run this aggregate in the restricted SQL editor.

```sql
select source, locale, seats, count(*) as requests
from public.team_waitlist
where created_at >= now() - interval '28 days'
group by source, locale, seats
order by requests desc;
```
