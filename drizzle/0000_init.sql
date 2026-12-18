CREATE TABLE "alerts" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" integer,
	"product_id" integer NOT NULL,
	"kind" text NOT NULL,
	"before_cents" integer NOT NULL,
	"after_cents" integer NOT NULL,
	"percent" real NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"delivered" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "price_snapshots" (
	"id" serial PRIMARY KEY NOT NULL,
	"product_id" integer NOT NULL,
	"run_id" integer,
	"price_cents" integer NOT NULL,
	"in_stock" boolean NOT NULL,
	"scraped_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" serial PRIMARY KEY NOT NULL,
	"store" text NOT NULL,
	"external_id" text NOT NULL,
	"group_key" text NOT NULL,
	"gtin" text,
	"title" text NOT NULL,
	"brand" text,
	"category" text,
	"url" text NOT NULL,
	"currency" text NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scrape_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"trigger" text DEFAULT 'cli' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text DEFAULT 'running' NOT NULL,
	"stores" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"changes" integer DEFAULT 0 NOT NULL,
	"alerts" integer DEFAULT 0 NOT NULL,
	"log" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "watches" (
	"group_key" text PRIMARY KEY NOT NULL,
	"target_cents" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_run_id_scrape_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."scrape_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_snapshots" ADD CONSTRAINT "price_snapshots_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_snapshots" ADD CONSTRAINT "price_snapshots_run_id_scrape_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."scrape_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alerts_created" ON "alerts" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "alerts_product" ON "alerts" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "price_snapshots_product_time" ON "price_snapshots" USING btree ("product_id","scraped_at");--> statement-breakpoint
CREATE INDEX "price_snapshots_time" ON "price_snapshots" USING btree ("scraped_at");--> statement-breakpoint
CREATE UNIQUE INDEX "products_store_external_id" ON "products" USING btree ("store","external_id");--> statement-breakpoint
CREATE INDEX "products_group_key" ON "products" USING btree ("group_key");--> statement-breakpoint
CREATE INDEX "scrape_runs_started" ON "scrape_runs" USING btree ("started_at");