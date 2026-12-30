import SingleNewEksAgenticObservabilityPattern from '../lib/single-new-eks-agentic-observability-pattern';
import { configureApp } from '../lib/common/construct-utils';

const app = configureApp();

new SingleNewEksAgenticObservabilityPattern(app, 'single-new-eks-agentic');
