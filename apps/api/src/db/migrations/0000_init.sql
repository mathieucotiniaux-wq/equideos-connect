CREATE TYPE "public"."account_role" AS ENUM('member', 'crc', 'admin');--> statement-breakpoint
CREATE TYPE "public"."account_status" AS ENUM('pending', 'validated', 'refused', 'suspended', 'banned', 'anonymized');--> statement-breakpoint
CREATE TYPE "public"."extension_status" AS ENUM('pending', 'accepted', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."group_order_status" AS ENUM('draft', 'seeking', 'franco_reached', 'ordering', 'completed', 'delivered', 'terminated', 'expired', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."participation_status" AS ENUM('interested', 'placed', 'paid', 'withdrawn', 'cancelled', 'undeclared');--> statement-breakpoint
CREATE TYPE "public"."proposal_role" AS ENUM('receiver', 'initiator');--> statement-breakpoint
CREATE TYPE "public"."service_type" AS ENUM('group_order', 'relay', 'help', 'adopt_my_foal');--> statement-breakpoint
CREATE TABLE "account" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" citext NOT NULL,
	"password_hash" text NOT NULL,
	"status" "account_status" DEFAULT 'pending' NOT NULL,
	"roles" "account_role"[] DEFAULT '{member}'::account_role[] NOT NULL,
	"adult_declared" boolean NOT NULL,
	"newsletter" boolean DEFAULT false NOT NULL,
	"last_active_at" timestamp with time zone,
	"validated_at" timestamp with time zone,
	"anonymized_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "account_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" uuid,
	"actor_role" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"action" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"reason" text,
	"request_id" text
);
--> statement-breakpoint
CREATE TABLE "block" (
	"blocker_id" uuid NOT NULL,
	"blocked_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "block_blocker_id_blocked_id_pk" PRIMARY KEY("blocker_id","blocked_id")
);
--> statement-breakpoint
CREATE TABLE "commune" (
	"insee" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"department" text NOT NULL,
	"postal_codes" text[] NOT NULL,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL,
	"centroid" geography(Point,4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography) STORED
);
--> statement-breakpoint
CREATE TABLE "consent" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"document" text NOT NULL,
	"version" text NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deadline_extension" (
	"id" uuid PRIMARY KEY NOT NULL,
	"interaction_id" uuid NOT NULL,
	"current_deadline_at" timestamp with time zone NOT NULL,
	"proposed_deadline_at" timestamp with time zone NOT NULL,
	"message" text,
	"status" "extension_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "deadline_extension_vote" (
	"extension_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"accept" boolean NOT NULL,
	"voted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deadline_extension_vote_extension_id_account_id_pk" PRIMARY KEY("extension_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "delivery_zone" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "delivery_zone_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "franco_grid_version" (
	"id" uuid PRIMARY KEY NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"effective_to" timestamp with time zone,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "franco_threshold" (
	"grid_version_id" uuid NOT NULL,
	"zone_id" uuid NOT NULL,
	"threshold_cents" integer,
	CONSTRAINT "franco_threshold_grid_version_id_zone_id_pk" PRIMARY KEY("grid_version_id","zone_id")
);
--> statement-breakpoint
CREATE TABLE "group_order" (
	"interaction_id" uuid PRIMARY KEY NOT NULL,
	"ec_code" text NOT NULL,
	"status" "group_order_status" DEFAULT 'draft' NOT NULL,
	"delivery_postal_code" text NOT NULL,
	"zone_id" uuid NOT NULL,
	"grid_version_id" uuid NOT NULL,
	"threshold_cents" integer NOT NULL,
	"receiver_id" uuid NOT NULL,
	"receiver_later" boolean DEFAULT false NOT NULL,
	"description" text,
	"total_cents" integer DEFAULT 0 NOT NULL,
	"placed_cents" integer DEFAULT 0 NOT NULL,
	"paid_cents" integer DEFAULT 0 NOT NULL,
	"participant_count" integer DEFAULT 0 NOT NULL,
	"franco_reached_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"terminated_at" timestamp with time zone,
	"forced_closed_at" timestamp with time zone,
	"cancel_reason" text,
	CONSTRAINT "group_order_ec_code_unique" UNIQUE("ec_code"),
	CONSTRAINT "group_order_threshold_check" CHECK ("group_order"."threshold_cents" > 0),
	CONSTRAINT "group_order_totals_check" CHECK ("group_order"."total_cents" >= 0 AND "group_order"."placed_cents" >= 0 AND "group_order"."paid_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "group_order_participation" (
	"participation_id" uuid PRIMARY KEY NOT NULL,
	"estimate_cents" integer NOT NULL,
	"placed_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	CONSTRAINT "gop_estimate_check" CHECK ("group_order_participation"."estimate_cents" > 0 AND "group_order_participation"."estimate_cents" <= 500000)
);
--> statement-breakpoint
CREATE TABLE "idempotency_key" (
	"account_id" uuid NOT NULL,
	"key" text NOT NULL,
	"route" text NOT NULL,
	"status_code" integer NOT NULL,
	"response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_key_account_id_key_pk" PRIMARY KEY("account_id","key")
);
--> statement-breakpoint
CREATE TABLE "interaction" (
	"id" uuid PRIMARY KEY NOT NULL,
	"service" "service_type" NOT NULL,
	"initiator_id" uuid NOT NULL,
	"commune_insee" text NOT NULL,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL,
	"approx_point" geography(Point,4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography) STORED,
	"deadline_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"event" text NOT NULL,
	"interaction_id" uuid,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	"push_status" text DEFAULT 'pending' NOT NULL,
	"email_status" text DEFAULT 'none' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone,
	"dedupe_key" text,
	CONSTRAINT "notification_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "notification_preference" (
	"account_id" uuid NOT NULL,
	"service" "service_type" NOT NULL,
	"event" text NOT NULL,
	"push" boolean NOT NULL,
	"email" boolean NOT NULL,
	"radius_km" integer,
	CONSTRAINT "notification_preference_account_id_service_event_pk" PRIMARY KEY("account_id","service","event")
);
--> statement-breakpoint
CREATE TABLE "participation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"interaction_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"status" "participation_status" NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"end_reason" text
);
--> statement-breakpoint
CREATE TABLE "postal_zone_rule" (
	"grid_version_id" uuid NOT NULL,
	"prefix" text NOT NULL,
	"zone_id" uuid NOT NULL,
	CONSTRAINT "postal_zone_rule_grid_version_id_prefix_pk" PRIMARY KEY("grid_version_id","prefix")
);
--> statement-breakpoint
CREATE TABLE "private_identity" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"last_name" text,
	"first_name" text,
	"phone" text,
	"customer_number_enc" text,
	"customer_verified_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "profile" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"pseudo" citext NOT NULL,
	"bio" text,
	"avatar_key" text,
	"postal_code" text NOT NULL,
	"commune_insee" text NOT NULL,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL,
	"approx_point" geography(Point,4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography) STORED,
	"radius_km" integer DEFAULT 30 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profile_pseudo_unique" UNIQUE("pseudo"),
	CONSTRAINT "profile_radius_km_check" CHECK ("profile"."radius_km" BETWEEN 5 AND 100)
);
--> statement-breakpoint
CREATE TABLE "role_proposal" (
	"id" uuid PRIMARY KEY NOT NULL,
	"interaction_id" uuid NOT NULL,
	"role" "proposal_role" NOT NULL,
	"candidate_id" uuid NOT NULL,
	"proposed_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answer" text,
	"answered_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "role_proposal_answer_check" CHECK ("role_proposal"."answer" IS NULL OR "role_proposal"."answer" IN ('accepted', 'declined'))
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"device_label" text,
	"push_token" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "session_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "block" ADD CONSTRAINT "block_blocker_id_account_id_fk" FOREIGN KEY ("blocker_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "block" ADD CONSTRAINT "block_blocked_id_account_id_fk" FOREIGN KEY ("blocked_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent" ADD CONSTRAINT "consent_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deadline_extension" ADD CONSTRAINT "deadline_extension_interaction_id_interaction_id_fk" FOREIGN KEY ("interaction_id") REFERENCES "public"."interaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deadline_extension_vote" ADD CONSTRAINT "deadline_extension_vote_extension_id_deadline_extension_id_fk" FOREIGN KEY ("extension_id") REFERENCES "public"."deadline_extension"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deadline_extension_vote" ADD CONSTRAINT "deadline_extension_vote_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "franco_threshold" ADD CONSTRAINT "franco_threshold_grid_version_id_franco_grid_version_id_fk" FOREIGN KEY ("grid_version_id") REFERENCES "public"."franco_grid_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "franco_threshold" ADD CONSTRAINT "franco_threshold_zone_id_delivery_zone_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."delivery_zone"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_order" ADD CONSTRAINT "group_order_interaction_id_interaction_id_fk" FOREIGN KEY ("interaction_id") REFERENCES "public"."interaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_order" ADD CONSTRAINT "group_order_zone_id_delivery_zone_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."delivery_zone"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_order" ADD CONSTRAINT "group_order_grid_version_id_franco_grid_version_id_fk" FOREIGN KEY ("grid_version_id") REFERENCES "public"."franco_grid_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_order" ADD CONSTRAINT "group_order_receiver_id_account_id_fk" FOREIGN KEY ("receiver_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_order_participation" ADD CONSTRAINT "group_order_participation_participation_id_participation_id_fk" FOREIGN KEY ("participation_id") REFERENCES "public"."participation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_key" ADD CONSTRAINT "idempotency_key_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interaction" ADD CONSTRAINT "interaction_initiator_id_account_id_fk" FOREIGN KEY ("initiator_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interaction" ADD CONSTRAINT "interaction_commune_insee_commune_insee_fk" FOREIGN KEY ("commune_insee") REFERENCES "public"."commune"("insee") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_interaction_id_interaction_id_fk" FOREIGN KEY ("interaction_id") REFERENCES "public"."interaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preference" ADD CONSTRAINT "notification_preference_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participation" ADD CONSTRAINT "participation_interaction_id_interaction_id_fk" FOREIGN KEY ("interaction_id") REFERENCES "public"."interaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participation" ADD CONSTRAINT "participation_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "postal_zone_rule" ADD CONSTRAINT "postal_zone_rule_grid_version_id_franco_grid_version_id_fk" FOREIGN KEY ("grid_version_id") REFERENCES "public"."franco_grid_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "postal_zone_rule" ADD CONSTRAINT "postal_zone_rule_zone_id_delivery_zone_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."delivery_zone"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_identity" ADD CONSTRAINT "private_identity_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile" ADD CONSTRAINT "profile_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile" ADD CONSTRAINT "profile_commune_insee_commune_insee_fk" FOREIGN KEY ("commune_insee") REFERENCES "public"."commune"("insee") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_proposal" ADD CONSTRAINT "role_proposal_interaction_id_interaction_id_fk" FOREIGN KEY ("interaction_id") REFERENCES "public"."interaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_proposal" ADD CONSTRAINT "role_proposal_candidate_id_account_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_proposal" ADD CONSTRAINT "role_proposal_proposed_by_account_id_fk" FOREIGN KEY ("proposed_by") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_entity_idx" ON "audit_log" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "commune_postal_codes_idx" ON "commune" USING gin ("postal_codes");--> statement-breakpoint
CREATE UNIQUE INDEX "deadline_extension_one_pending_idx" ON "deadline_extension" USING btree ("interaction_id") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "group_order_status_idx" ON "group_order" USING btree ("status");--> statement-breakpoint
CREATE INDEX "interaction_point_idx" ON "interaction" USING gist ("approx_point");--> statement-breakpoint
CREATE INDEX "interaction_service_deadline_idx" ON "interaction" USING btree ("service","deadline_at");--> statement-breakpoint
CREATE INDEX "notification_account_idx" ON "notification" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "notification_pending_idx" ON "notification" USING btree ("push_status");--> statement-breakpoint
CREATE UNIQUE INDEX "participation_one_active_idx" ON "participation" USING btree ("interaction_id","account_id") WHERE status IN ('interested', 'placed', 'paid');--> statement-breakpoint
CREATE INDEX "participation_account_idx" ON "participation" USING btree ("account_id","status");--> statement-breakpoint
CREATE INDEX "participation_interaction_idx" ON "participation" USING btree ("interaction_id");--> statement-breakpoint
CREATE INDEX "profile_point_idx" ON "profile" USING gist ("approx_point");--> statement-breakpoint
CREATE UNIQUE INDEX "role_proposal_one_pending_idx" ON "role_proposal" USING btree ("interaction_id","role") WHERE answer IS NULL AND revoked_at IS NULL;--> statement-breakpoint
CREATE INDEX "session_account_idx" ON "session" USING btree ("account_id");