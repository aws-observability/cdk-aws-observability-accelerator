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
