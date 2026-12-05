-- Map pins for the production centers, so players see how far each center
-- is while choosing one (navbar CenterSelector, /centers). Every center's
-- latitude/longitude was NULL, so no distance could ever show.
--
-- Source: each center's own mapUrl, opened in a browser on 2026-12-05 and
-- read off the pin (short share links carry no coordinates server-side).
-- ABCA's link is a directions link: its pin is the destination
-- (!1d73.9685663!2d18.5537341), not the @18.5632243,73.8575244 viewport.
--
-- Data only. Matched by slug and only where no pin is set, so it is a no-op
-- on databases without these centers and never overwrites a pin an admin
-- has saved from the General tab's Map pin field. Re-runnable.
UPDATE "Center" SET "latitude" = 18.5605403, "longitude" = 73.9610753
  WHERE "slug" = 'top-play' AND "latitude" IS NULL AND "longitude" IS NULL;

UPDATE "Center" SET "latitude" = 18.5537341, "longitude" = 73.9685663
  WHERE "slug" = 'abca' AND "latitude" IS NULL AND "longitude" IS NULL;

UPDATE "Center" SET "latitude" = 18.590685, "longitude" = 73.9562742
  WHERE "slug" = 'akash-lohegaon' AND "latitude" IS NULL AND "longitude" IS NULL;
