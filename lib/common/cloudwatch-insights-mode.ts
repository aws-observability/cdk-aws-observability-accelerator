import { addons, utils } from '@aws-quickstart/eks-blueprints';
import { Annotations, Aspects, IAspect } from 'aws-cdk-lib';
import { CfnAddon } from 'aws-cdk-lib/aws-eks';
import { Construct, IConstruct } from 'constructs';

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

const addOnVersionPattern = /^v(\d+)\.(\d+)\.(\d+)-eksbuild\.\d+$/;

function atLeast(version: string, minimum: string): boolean {
    const [, ...parts] = addOnVersionPattern.exec(version)!;
    const required = minimum.split('.').map(Number);
    for (let i = 0; i < required.length; i++) {
        const actual = Number(parts[i]);
        if (actual !== required[i]) return actual > required[i];
    }
    return true;
}

/**
 * Reads the optional `cloudWatchInsightsAddOnVersion` pin, for example `v8.0.0-eksbuild.1`.
 * Unset keeps the Blueprints `auto` resolution. The OTel modes reject pins older than 6.2.0.
 */
export function cloudWatchInsightsAddOnVersion(scope: Construct, mode: CloudWatchInsightsMode): string | undefined {
    const value = utils.valueFromContext(scope, CLOUDWATCH_INSIGHTS_ADDON_VERSION_KEY, undefined);
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !addOnVersionPattern.test(value)) {
        throw new Error(`Set ${CLOUDWATCH_INSIGHTS_ADDON_VERSION_KEY} to an add-on version such as "v8.0.0-eksbuild.1" ` +
            `(received ${JSON.stringify(value)}).`);
    }
    if (mode !== 'classic' && !atLeast(value, OTEL_MINIMUM_ADDON_VERSION)) {
        throw new Error(`${CLOUDWATCH_INSIGHTS_MODE_KEY}=${mode} needs amazon-cloudwatch-observability ` +
            `${OTEL_MINIMUM_ADDON_VERSION} or later (received ${value}).`);
    }
    return value;
}

// Configuration values documented for amazon-cloudwatch-observability 6.2.0 and later:
// https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/container-insights-eks-otel.html
const configurationValues: Record<CloudWatchInsightsMode, Record<string, unknown> | undefined> = {
    classic: undefined,
    otel: { containerInsights: { enabled: false }, otelContainerInsights: { enabled: true } },
    dual: { containerInsights: { enabled: true }, otelContainerInsights: { enabled: true } }
};

/**
 * Fails synthesis when an OTel mode resolves to an add-on build older than 6.2.0, for example when
 * `auto` falls back to the Blueprints offline version map because no EKS credentials are available.
 */
class OtelAddOnVersionCheck implements IAspect {
    constructor(private readonly mode: CloudWatchInsightsMode) {}

    visit(node: IConstruct): void {
        if (!(node instanceof CfnAddon) || node.addonName !== 'amazon-cloudwatch-observability') return;
        const version = node.addonVersion;
        if (version && addOnVersionPattern.test(version) && !atLeast(version, OTEL_MINIMUM_ADDON_VERSION)) {
            Annotations.of(node).addError(`${CLOUDWATCH_INSIGHTS_MODE_KEY}=${this.mode} needs amazon-cloudwatch-observability ` +
                `${OTEL_MINIMUM_ADDON_VERSION} or later, but ${version} was selected. ` +
                `Pin ${CLOUDWATCH_INSIGHTS_ADDON_VERSION_KEY} to a ${OTEL_MINIMUM_ADDON_VERSION} or later build.`);
        }
    }
}

/**
 * Builds the props for `ObservabilityBuilder.withCloudWatchInsightsProps()`. Call it before
 * `enableNativePatternAddOns()`, which creates the add-on from the props set at that point.
 * The classic default returns empty props, so the synthesized add-on is unchanged. The OTel modes
 * also register a synthesis check on the add-on version.
 */
export function cloudWatchInsightsProps(scope: Construct): addons.CloudWatchInsightsAddOnProps {
    const mode = cloudWatchInsightsMode(scope);
    const version = cloudWatchInsightsAddOnVersion(scope, mode);
    const values = configurationValues[mode];
    if (mode !== 'classic') {
        Aspects.of(scope).add(new OtelAddOnVersionCheck(mode));
    }
    return {
        ...(version ? { version } : {}),
        ...(values ? { customCloudWatchAgentConfig: values } : {})
    };
}
