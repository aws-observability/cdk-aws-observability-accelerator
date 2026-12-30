// Shared by the static website and the local MCP server.
const vocabulary = {
  cluster: {
    New: /\b(new|greenfield|from scratch|creat(?:e|ing) (?:an? )?(?:eks )?cluster)\b/i,
    Existing: /\b(existing|import(?:ed)?|already (?:have|run|running|operate)|current cluster|my cluster|our cluster)\b/i,
  },
  compute: {
    "Auto Mode": /\bauto[- ]?mode\b/i,
    Fargate: /\b(fargate|serverless)\b/i,
    "NVIDIA GPU": /\b(nvidia|gpu|gpus|dcgm)\b/i,
    Inferentia: /\b(inferentia|inf[12]|neuron)\b/i,
    Graviton: /\b(graviton|arm64|arm-based|arm)\b/i,
    EC2: /\b(ec2|managed node groups?|worker nodes?)\b/i,
  },
  destination: {
    CloudWatch: /\b(cloud[-\s]?watch|aws[- ]native|container insights)\b/i,
    "AMP + Grafana": /\b(amp|prometheus|grafana|open[- ]source|oss)\b/i,
    "ADOT + CloudWatch": /\b(mixed|hybrid telemetry|adot (?:to|with) cloudwatch|opentelemetry (?:to|with) cloudwatch)\b/i,
    "Kubecost + AMP": /\b(kube[- ]?cost|cost[- ](?:monitoring|allocations?)|(?:monitor|allocat(?:e|ing)|track(?:ing)?) (?:my |our |the )?(?:eks |kubernetes |k8s |cluster |namespace )?(?:costs?|spend(?:ing)?))\b/i,
    "Cluster only": /\b(cluster only|bare cluster|cluster foundation|without observability|no add[- ]?ons)\b/i,
    Langfuse: /\blangfuse\b/i,
  },
  accounts: {
    Multiple: /\b(multi(?:ple)?[- ]accounts?|cross[- ]account|multi[- ]region|several accounts)\b/i,
    Single: /\b(single[- ]account|one account)\b/i,
  },
};

// "Low-cost monitoring" describes a budget, not a request for a cost dashboard.
const budget = /\b(?:low(?:er|est)?|minimal|zero|no-)[- ]?costs?\b/gi;

const unsupported = /\b(ecs|gke|aks|lambda|on[- ]prem(?:ises)?|eks[- ]?anywhere|managed (?:prometheus )?(?:collectors?|scrap(?:ers?|ing))|agentless (?:prometheus )?scrap(?:ers?|ing)|opensearch|datadog|new[- ]?relic|azure|honeycomb)\b/i;
// A collection or roadmap can answer a request without inventing a deployable stack.
const agentCoreRoadmap = {
  title: "AgentCore observability", guide: "agentcore/",
  description: "Trace a managed agent session, evaluate its responses and inspect tool policy decisions.",
};
const aiopsRoadmap = {
  title: "AIOps investigations", guide: "aiops/",
  description: "Follow an alarm into an investigation with workload telemetry, change history and AWS Ops Agent.",
};
const bedrockRoadmap = {
  title: "Bedrock model observability", guide: "managed-ai/#amazon-bedrock-model-invocations",
  description: "Explore the planned standalone model dashboard and the walkthrough for a model call from an EKS application.",
};
const inferenceRoadmap = {
  title: "Training and inference on EKS", guide: "self-managed-ai/#training-serving-and-agents-on-the-roadmap",
  description: "Explore proposed patterns for distributed training, model serving queues and time to first token.",
};
const eksAgentRoadmap = {
  title: "Agent observability on EKS", guide: "self-managed-ai/#training-serving-and-agents-on-the-roadmap",
  description: "Explore planned session tracing and tool policy evidence for Strands Box agents on Amazon EKS.",
};

const selfManagedGuide = {
  title: "Self-managed AI on EKS", guide: "self-managed-ai/",
  description: "Browse deployable GPU and Inferentia telemetry and the roadmap for training and inference.",
  overview: "Patterns available",
};
const managedGuide = {
  title: "Managed AI on AWS", guide: "managed-ai/",
  description: "Choose between direct Bedrock model invocation, an AgentCore session and a Greenlight tool policy decision.",
};

const agentEnvironmentGuide = {
  title: "Where does your agent run?", guide: "#start",
  description: "Choose self-managed AI for agents in an EKS pod or managed AI for agents on an AgentCore Runtime.",
  overview: "Choose an environment",
};

function requestedGuide(text, included) {
  const requested = phrase => {
    const match = phrase.exec(text);
    return match && !isNegated(text, match);
  };
  if (requested(/\b(?:ai[- ]?ops|(?:dev)?ops[- ]?agent)\b/i)) return aiopsRoadmap;
  if (requested(/\b(?:bedrock\s+)?agent[- ]?core\b/i)) return agentCoreRoadmap;
  if (requested(/\b(?:agents? for (?:amazon )?bedrock|bedrock agents?)\b/i)) return managedGuide;
  if (requested(/\bbedrock\b/i)) return bedrockRoadmap;
  if (requested(/\b(?:trainium|trn[123]|vllm|ray serve|slurm|distributed training|training progress|time to first token)\b/i)) return inferenceRoadmap;
  if (requested(/\b(?:greenlight|strands\s*box|ai agents?|agentic workloads?|agent (?:observability|sessions?|trac(?:es?|ing))|trace my agent)\b/i)) {
    if (requested(/\b(?:eks|kubernetes|k8s|self[- ]managed ai)\b/i)) return eksAgentRoadmap;
    if (requested(/\bmanaged ai\b/i)) return managedGuide;
    return agentEnvironmentGuide;
  }
  if (requested(/\bself[- ]managed ai\b/i)) {
    return included.compute.length ? undefined : selfManagedGuide;
  }
  if (requested(/\bmanaged ai\b/i)) return managedGuide;
}

const generic = /\b(eks|kubernetes|cluster|metrics|logs|traces|monitoring|observability|pattern)\b/i;

export const dimensions = {
  cluster: "cluster", compute: "compute", destination: "destination", accounts: "accounts",
};

export function choices(patterns, key) {
  return [...new Set(patterns.map(pattern => pattern[key]))].sort();
}

const negator = "\\b(?:not|no|never|without|avoid(?:ing)?|exclud(?:e|ing)|skip(?:ping)?|except(?: for)?|other than|(?:anything|everything|all) but|" +
  "instead of|rather than|cannot|(?:do|does|did|is|are|ca|could|wo|would)n['’]?t)\\s+";
const filler = "(?:(?:want|need|wish|like|plan|planning|going|to|use|using|have|having|require|include|including|create|creating|deploy|" +
  "deploying|run|running|install|add|send|sending|really|currently|yet|be|interested|looking|in|for|on|into|with|" +
  "metrics|logs|traces|data|telemetry|anything|a|an|any|the|my|our|another|amazon|aws|managed)\\s+)*";
// Up to four words of a listed item, stopping where the request turns to something it does want.
const item = "(?:(?!(?:or|nor|and|but|with|want|need|use|using|on|for|to)\\b)[\\w+-]+\\s*){1,4}";
const negated = new RegExp(negator + filler + "$", "i");
const negatedList = new RegExp(negator + filler + "(?:" + item + "(?:,\\s*|,?\\s*\\bn?or\\s+))+" + filler + "$", "i");
const listContinues = new RegExp("^(?:\\s*,\\s*" + item + ")*,?\\s*\\bn?or\\b", "i");
const declined = /^\s+(?:(?:is|are)\s+not|(?:is|are)n['’]?t|not)\s+(?:needed|required|wanted|necessary|allowed|an option)\b/i;

function isNegated(text, match) {
  const before = text.slice(0, match.index);
  const after = text.slice(match.index + match[0].length);
  if (/\bwhy (?:not|don['’]?t (?:we|i))\s+(?:use\s+)?$/i.test(before)) return false;
  if (negated.test(before) || /\bnon-$/i.test(before) || declined.test(after)) return true;
  // "without Grafana, Prometheus or CloudWatch" rules out every item. "not Grafana, CloudWatch" asks for the second.
  return negatedList.test(before) && (/\bn?or\s+(?:an?\s+|the\s+)?$/i.test(before) || listContinues.test(after));
}

// Ruling out a service also rules out each destination that includes it.
const parts = {
  "ADOT + CloudWatch": ["CloudWatch"],
  "AMP + CloudWatch": ["CloudWatch", "AMP + Grafana"],
  "Kubecost + AMP": ["AMP"],
};

function rejects(pattern, key, value) {
  return accepts(pattern, key, value) || (key === "destination" && Boolean(parts[pattern.destination]?.includes(value)));
}

function accepts(pattern, key, value) {
  if (key === "compute" && value === "EC2" && pattern.compute === "Existing nodes") return true;
  return pattern[key] === value;
}

// Opt-in features are matched before the dimensions. A longer phrase wins over one it contains,
// so "agent sessions in CloudWatch Omni" selects the agent sessions feature, not Omni onboarding.
function findFeatures(patterns, text) {
  const hits = [];
  for (const pattern of patterns) {
    for (const feature of pattern.features || []) {
      for (const term of feature.terms) {
        const match = new RegExp("\\b(?:" + term + ")\\b", "i").exec(text);
        if (match && !isNegated(text, match)) hits.push({ id: feature.id, start: match.index, end: match.index + match[0].length });
      }
    }
  }
  const kept = hits.filter(hit => !hits.some(other => other.id !== hit.id && other.start <= hit.start &&
    other.end >= hit.end && other.end - other.start > hit.end - hit.start));
  // Blank the feature phrases so words inside them, such as CloudWatch, do not also filter destinations.
  let rest = text;
  for (const hit of hits) rest = rest.slice(0, hit.start) + " ".repeat(hit.end - hit.start) + rest.slice(hit.end);
  return { ids: [...new Set(kept.map(hit => hit.id))], rest };
}

function parse(request) {
  const text = request.replace(budget, " ");
  const include = {};
  const exclude = {};
  for (const [key, options] of Object.entries(vocabulary)) {
    include[key] = [];
    exclude[key] = [];
    for (const [value, phrase] of Object.entries(options)) {
      const mentions = [...text.matchAll(new RegExp(phrase, "gi"))];
      const wanted = mentions.filter(match => !isNegated(text, match)).map(match => match[0].toLowerCase());
      const unwanted = mentions.map(match => match[0].toLowerCase()).filter(word => !wanted.includes(word));
      if (wanted.length) include[key].push(value);
      if (unwanted.length) exclude[key].push(value);
      if (value === "AMP + Grafana" && unwanted.some(word => /^(?:amp|prometheus)$/.test(word))) exclude[key].push("AMP");
    }
  }
  const destinations = include.destination;
  if (destinations.includes("ADOT + CloudWatch")) {
    include.destination = destinations.filter(v => ["ADOT + CloudWatch", "Kubecost + AMP"].includes(v));
  }
  else if (include.accounts.includes("Multiple") && destinations.length) {
    include.destination = destinations.map(v => ["CloudWatch", "AMP + Grafana"].includes(v) ? "AMP + CloudWatch" : v);
  }
  if (include.compute.length > 1) include.compute = include.compute.filter(v => v !== "EC2");
  return { include, exclude };
}

const questions = {
  cluster: "Are you creating a new cluster or using an existing one?",
  destination: "Where do you want to explore your telemetry?",
  compute: "Which compute option does your workload use?",
  accounts: "Does your setup span multiple AWS accounts?",
};

export function recommend(patterns, request = "", filters = {}) {
  const text = request.trim();
  const exact = patterns.find(pattern => pattern.id === text);
  const features = exact ? { ids: [], rest: "" } : findFeatures(patterns, text);
  const { include, exclude } = parse(exact ? "" : features.rest.replace(new RegExp(unsupported, "gi"), " "));
  if (!exact && /^(?:single-new-eks-|existing-eks-|multi-acc-new-eks-)\S+$/.test(text)) {
    return { status: "unsupported", message: "That pattern ID is not in the released catalog.", matches: [] };
  }
  // A qualified EKS feature can share keywords with a generic agent roadmap request.
  const qualifiedFeature = features.ids.length && /\b(?:eks|kubernetes|k8s|self[- ]managed ai|langfuse|bifrost|omni)\b/i.test(text);
  const resource = !exact && requestedGuide(qualifiedFeature ? features.rest : text, include);
  if (resource) {
    const status = resource.overview ? "guide" : "planned";
    const message = resource.overview || resource.title + " is on the roadmap.";
    return { status, message, resource, matches: [] };
  }
  const unsupportedTerm = [...text.matchAll(new RegExp(unsupported, "gi"))].find(match => !isNegated(text, match));
  if (!exact && unsupportedTerm) {
    return { status: "unsupported", message: "The released catalog has no qualified pattern for “" + unsupportedTerm[0] + "”.", matches: [] };
  }
  const understood = features.ids.length > 0 || Object.values(include).some(v => v.length) || Object.values(exclude).some(v => v.length);
  if (text && !exact && !understood && !generic.test(text)) {
    return { status: "unrecognized", message: "I couldn’t identify an EKS setup in that description. Choose a filter or describe your cluster and telemetry destination.", matches: [] };
  }
  const offers = pattern => features.ids.every(id => (pattern.features || []).some(feature => feature.id === id));
  const matches = (exact ? [exact] : patterns).filter(pattern => offers(pattern) && Object.keys(dimensions).every(key => {
    if (filters[key] && !accepts(pattern, key, filters[key])) return false;
    const positive = include[key];
    return (!positive.length || positive.some(value => accepts(pattern, key, value))) &&
      !exclude[key].some(value => rejects(pattern, key, value));
  }));
  if (!matches.length) {
    return { status: "unsupported", message: "No released pattern matches this combination. Change a requirement or browse the full catalog.", matches };
  }
  const found = matches[0].features?.filter(feature => features.ids.includes(feature.id)) || [];
  const extra = found.length ? { features: found.map(({ id, title, summary, guide }) => ({ id, title, summary, guide })) } : {};
  if (matches.length === 1) return { status: "match", message: "One pattern fits your setup.", matches, ...extra };
  for (const dimension of Object.keys(questions)) {
    const options = choices(matches, dimension);
    if (options.length > 1) return { status: "clarify", message: questions[dimension], dimension, options, matches, ...extra };
  }
  return { status: "compare", message: "Compare the matching guides to choose a pattern.", matches, ...extra };
}

export function catalogUrl(path, baseUrl, directory) {
  const root = new URL(directory, baseUrl);
  const destination = new URL(path, baseUrl);
  if (!["https:", "http:"].includes(destination.protocol) ||
      destination.origin !== root.origin || !destination.pathname.startsWith(root.pathname)) {
    throw new TypeError("Catalog links must stay within their published directory.");
  }
  return destination;
}

function guideSection(guide, anchor) {
  if (!/^[a-z0-9_-]+$/i.test(anchor)) throw new TypeError("Invalid guide section.");
  const section = new URL(guide);
  section.hash = anchor;
  return section.href;
}

export function patternPlan(pattern, baseUrl) {
  const guide = catalogUrl(pattern.guide, baseUrl, "patterns/");
  const base = "make pattern " + pattern.id;
  const stack = pattern.stack ? " " + pattern.stack : "";
  return {
    id: pattern.id, title: pattern.title, description: pattern.description,
    cluster: pattern.cluster, compute: pattern.compute, destination: pattern.destination, accounts: pattern.accounts,
    prerequisites: pattern.prerequisites, cost: pattern.cost, ownership: pattern.ownership,
    guide: guide.href, validation: guideSection(guide, pattern.validation), teardown: guideSection(guide, pattern.teardown),
    commands: { synth: base + " synth" + stack, verify: pattern.verifyCommand, destroy: base + " destroy" + stack },
  };
}
