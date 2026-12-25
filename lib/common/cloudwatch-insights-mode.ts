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

/** OTel Container Insights and dual publishing need add-on v6.2.0-eksbuild.1 or later. */
export const OTEL_MINIMUM_ADDON_VERSION = '6.2.0';

/** Reads `cloudWatchInsightsMode` from CDK context. Unset means `classic`, the existing default. */
export function cloudWatchInsightsMode(scope: Construct): CloudWatchInsightsMode {
    const value = utils.valueFromContext(scope, CLOUDWATCH_INSIGHTS_MODE_KEY, 'classic');
    if (typeof value !== 'string' || !(cloudWatchInsightsModes as readonly string[]).includes(value)) {
        throw new Error(`Set ${CLOUDWATCH_INSIGHTS_MODE_KEY} to one of ${cloudWatchInsightsModes.join(', ')} ` +
            `(received ${JSON.stringify(value)}).`);
    }
    return value as CloudWatchInsightsMode;
}
