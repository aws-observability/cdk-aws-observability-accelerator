import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as blueprints from '@aws-quickstart/eks-blueprints';
import { Token } from 'aws-cdk-lib';
import { Construct } from 'constructs';

/**
 * Opt-in onboarding of a two-service sample into an existing Amazon CloudWatch Omni space.
 *
 * The space owner creates the Omni domain, space, Dataset integration, Transaction Search
 * (OTel span ingestion) and IAM Identity Center sign-in. This module never touches them.
 * It only configures what the cluster operator owns: the CloudWatch Observability add-on
 * OTLP endpoint and the sample workloads that send OTLP to it.
 */
export const OMNI_CONTEXT_KEY = 'omniOnboarding';

/** Regions listed in "Supported Regions for CloudWatch Omni" (December 2026). */
export const OMNI_REGIONS: readonly string[] = [
    'us-east-1', 'us-east-2', 'us-west-2', 'ca-central-1', 'sa-east-1', 'ap-south-1',
    'ap-southeast-1', 'ap-southeast-2', 'ap-northeast-1', 'eu-central-1', 'eu-west-1', 'eu-west-2'
];

/** The OTLP endpoint is on by default from version 8.0.0 of the add-on. */
export const MIN_ADDON_MAJOR = 8;

/** EKS default build for Kubernetes 1.35 in us-east-1 on 2026-12-25 (aws eks describe-addon-versions). */
export const DEFAULT_ADDON_VERSION = 'v8.0.1-eksbuild.1';

export const SAMPLE_IMAGES = {
    python: 'public.ecr.aws/docker/library/python:3.15.3-slim',
    otelPython: 'ghcr.io/open-telemetry/opentelemetry-operator/autoinstrumentation-python:0.67b1'
};

export const FRONTEND = 'omni-frontend';
export const BACKEND = 'omni-backend';
export const TRAFFIC = 'omni-traffic';
const PORT = 8080;
const AGENT_OTLP_HTTP = 'http://cloudwatch-agent.amazon-cloudwatch.svc.cluster.local:4318';
const OTEL_DIR = '/otel-auto-instrumentation-python';
