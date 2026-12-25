import { addons, utils } from '@aws-quickstart/eks-blueprints';
import { Construct } from 'constructs';

/**
 * How the `amazon-cloudwatch-observability` EKS add-on publishes Container Insights.
 * - classic: Enhanced Container Insights (Classic) only, with the add-on's default configuration.
 * - otel: OTel Container Insights only. Classic Container Insights is turned off.
 * - dual: both pipelines at once, for a time-bounded migration.
 */
export const cloudWatchInsightsModes = ['classic', 'otel', 'dual'] as const;
export type CloudWatchInsightsMode = typeof cloudWatchInsightsModes[number];

export const CLOUDWATCH_INSIGHTS_MODE_KEY = 'cloudWatchInsightsMode';
export const CLOUDWATCH_INSIGHTS_ADDON_VERSION_KEY = 'cloudWatchInsightsAddOnVersion';
