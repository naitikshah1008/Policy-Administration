-- Supabase can serve public tables over its own web API. Row level security with no
-- policies closes that door. The app connects as the table owner, so it is unaffected.
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE policies ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE policy_actions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE coverages ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE coverage_versions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE refunds ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE journals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE postings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE provider_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notices ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER FUNCTION forbid_change() SET search_path = public;
--> statement-breakpoint
ALTER FUNCTION check_journal_balanced() SET search_path = public;
