"""Regenerate the checked-in diagrams with Python 3.9+ and the bundled service icons."""

import argparse
import sys

from diagram import Diagram, OUTPUT


def elbow(d, a, b, label, y, *, start="s", end="n", sf=0.5, tf=0.5, at=None, control=False):
    ax, _ = d.port(a, start, sf)
    bx, _ = d.port(b, end, tf)
    d.wire(a, b, label, start=start, end=end, sf=sf, tf=tf, via=[(ax, y), (bx, y)], at=at, control=control)


def single(d, name, compute, *, imported=False, split=False, fargate=False, region_height=519):
    d.zone("region", (16, 18, 1048, region_height), "Workload account", note="AWS Region")
    d.zone(
        "eks",
        (37, 67, 1006, 332),
        name,
        "cluster",
        "region",
        icon="eks",
        supplied=imported,
        note="Imported cluster" if imported else "Amazon EKS",
    )
    if split:
        d.zone("control", (58, 121, 194, 246), "Control plane", "compute", "eks")
        d.zone(
            "compute", (265, 121, 755, 246), compute, "compute", "eks", icon="fargate" if fargate else None
        )
    else:
        d.zone("compute", (58, 121, 962, 246), compute, "compute", "eks", icon="fargate" if fargate else None)


def prometheus(title, compute, subject, details, *, imported=False, log_agent=None, control_logs=True):
    d = Diagram(
        title,
        "CDK creates AMP. In-cluster collectors export telemetry. The supplied Grafana workspace queries the configured AMP, CloudWatch and X-Ray data sources."
        + (
            " Only Fargate profiles with log-write permissions deliver pod logs. The default profile needs that grant (#226)."
            if "Fargate" in compute
            else ""
        ),
        700,
    )
    single(
        d,
        "Existing EKS cluster" if imported else "EKS observability cluster",
        compute,
        imported=imported,
        split=control_logs,
        fargate="Fargate" in compute,
    )
    both_logs = control_logs and log_agent
    workload_width = 249 if both_logs else 447
    d.node("workload", "compute", (285, 173, workload_width, 59), subject, details)
    d.node("metrics", "compute", (285, 279, 204, 64), "ADOT for AMP", "Prometheus receiver", "agent")
    d.node("traces", "compute", (525, 279, 207, 64), "ADOT for X-Ray", "OTLP receiver", "agent")
    d.node("flux", "compute", (775, 173, 223, 59), "Flux controllers", "Sync dashboard manifests", "operator")
    d.node(
        "operator",
        "compute",
        (775, 279, 223, 64),
        "Grafana Operator",
        "Dashboards and data source",
        "operator",
    )
    if both_logs:
        d.node("podlogs", "compute", (576, 173, 156, 59), log_agent, "Pod logs", "agent")
        d.wire("workload", "podlogs", "pod output", start="e", end="w")
    if log_agent and not control_logs:
        d.node(
            "logs",
            "compute",
            (77, 279, 167, 64),
            log_agent,
            "Profile role" if "Fargate" in compute else "Pod log output",
            "agent",
        )
        elbow(d, "workload", "logs", "pod output", 254, start="w", sf=0.5, at=(185, 251))
    else:
        d.node("logs", "control", (73, 222, 164, 74), "Control-plane logs", "API, audit and more", "eks")
    d.node("cw", "region", (61, 454, 190, 62), "CloudWatch Logs", "Log groups", "cw")
    d.node("amp", "region", (285, 454, 204, 62), "Managed Prometheus", "AMP workspace", "amp")
    d.node("xray", "region", (525, 454, 207, 62), "AWS X-Ray", "Application traces", "xray")
    d.node("ssm", "region", (775, 454, 223, 62), "Parameter Store", "Grafana API credential", "ssm")
    d.zone("supplied", (730, 569, 311, 106), "Existing workspace", "external", supplied=True)
    d.node("amg", "supplied", (749, 609, 275, 55), "Amazon Managed Grafana", "", "amg")
    for target, label in (("metrics", "scraped metrics"), ("traces", "OTLP spans")):
        tx, _ = d.port(target, "n", 0.5)
        start_fraction = min(0.93, (tx - 285) / workload_width)
        elbow(d, "workload", target, label, 252, sf=start_fraction, at=(tx + 44, 256))
    d.wire("flux", "operator", "dashboard CRs", at=(947, 258), control=True)
    elbow(
        d, "logs", "cw", "permitted profiles" if "Fargate" in compute else "log delivery", 424, at=(210, 428)
    )
    if both_logs:
        d.wire(
            "podlogs",
            "cw",
            "container logs",
            start="e",
            end="n",
            tf=0.78,
            via=[(753, 202.5), (753, 409), (d.port("cw", "n", 0.78)[0], 409)],
            at=(638, 404),
        )
    d.wire("metrics", "amp", "remote write", at=(437, 429))
    d.wire("traces", "xray", "export spans", at=(680, 429))
    d.wire("ssm", "operator", "via External Secrets", start="n", end="s", at=(896, 429), control=True)
    d.wire(
        "operator",
        "amg",
        "publish dashboards",
        start="e",
        end="e",
        via=[(1030, 311), (1030, 636.5)],
        at=(958, 551),
        control=True,
    )
    d.wire(
        "amg", "amp", "query workspace", start="w", end="s", via=[(387, 636.5)], at=(442, 590), control=True
    )
    for backend, fraction, label in (("cw", 0.22, "query logs"), ("xray", 0.78, "query traces")):
        end_x, _ = d.port(backend, "s", 0.5)
        _, start_y = d.port("amg", "w", fraction)
        d.wire(
            "amg",
            backend,
            label,
            start="w",
            end="s",
            sf=fraction,
            via=[(end_x, start_y)],
            at=(end_x + 43, 590),
            control=True,
        )
    return d


def cloudwatch(
    title, compute, *, imported=False, mode="native", trace="X-Ray daemon", control=True, fargate=False
):
    scope = "The stack imports the cluster and VPC." if imported else "CDK provisions the cluster."
    d = Diagram(
        title,
        scope
        + (
            " Collectors run in EKS and export to CloudWatch and X-Ray. "
            if trace
            else " The CloudWatch Observability add-on runs the agent and Fluent Bit. "
        )
        + (
            "The metrics collector also reads kubelet metrics through the API server. Fargate pod logs require a separately configured built-in log router."
            if fargate
            else "Control-plane and pod logs have different producers."
        ),
        650 if mode == "mixed" else 565,
    )
    single(
        d,
        "Existing EKS cluster" if imported else "EKS observability cluster",
        compute,
        imported=imported,
        split=True,
        fargate=fargate,
        region_height=611 if mode == "mixed" else 519,
    )
    d.node("api", "control", (74, 218, 162, 78), "Kubernetes API", "EKS-managed control plane", "eks")
    d.node(
        "apps",
        "compute",
        (290, 174, 707, 55),
        "Workload pods",
        "Prometheus targets and instrumented requests" if fargate else "Node metrics and pod telemetry",
    )
    metrics_agent = "CloudWatch agent" if mode == "native" else "ADOT Collector"
    d.node(
        "metrics",
        "compute",
        (285, 278, 204, 64),
        metrics_agent,
        "Container metrics" if mode == "native" else "Prometheus receiver",
        "agent",
    )
    if not fargate:
        d.node("fluent", "compute", (525, 278, 207, 64), "Fluent Bit", "Container log files", "agent")
    if trace:
        d.node("trace", "compute", (775, 278, 223, 64), trace, "Application traces", "agent")
    for target, label in (("metrics", "metrics"), ("fluent", "pod logs"), ("trace", "trace data")):
        if target in d.boxes:
            tx, _ = d.port(target, "n", 0.5)
            elbow(d, "apps", target, label, 252, sf=(tx - 290) / 707, at=(tx + 48, 256))
    d.node(
        "cwmetrics",
        "region",
        (263, 454, 247, 63),
        "Amazon CloudWatch" if mode == "native" else "CloudWatch Logs",
        "Container Insights" if mode == "native" else "EMF log events",
        "cw",
    )
    elbow(
        d, "metrics", "cwmetrics", "publish metrics" if mode == "native" else "export EMF", 421, at=(445, 430)
    )
    if mode == "mixed":
        d.node(
            "extracted",
            "region",
            (263, 548, 247, 64),
            "CloudWatch metrics",
            "ContainerInsights/Prometheus",
            "cw",
        )
        d.wire("cwmetrics", "extracted", "extract metrics", at=(457, 537))
    if fargate:
        d.wire(
            "api",
            "metrics",
            "kubelet metrics via API proxy",
            start="e",
            end="w",
            via=[(261, 257), (261, 310)],
        )
    if control or not fargate:
        d.node("cwlogs", "region", (523, 454, 211, 63), "CloudWatch Logs", "Log groups", "cw")
        if not fargate:
            d.wire("fluent", "cwlogs", "log delivery", at=(684, 426))
        if control:
            elbow(d, "api", "cwlogs", "enabled control-plane logs", 407, tf=0.17, at=(245, 403))
    if trace:
        d.node("xray", "region", (775, 454, 223, 63), "AWS X-Ray", "Trace segments", "xray")
        d.wire("trace", "xray", "export segments", at=(939, 427))
    return d


def extension(title, source, detail, *, existing=False, logs=False, health=False):
    cluster_name = "Existing EKS cluster" if existing else "EKS cluster"
    d = Diagram(
        title,
        "The extension runs inside the open-source EKS pattern. "
        + (
            "ADOT runs as a Deployment. Its filelog receiver tails files on the collector's node and exports records to CloudWatch Logs."
            if logs
            else "The collector writes samples into AMP. The existing Grafana workspace queries AMP."
        ),
        600 if logs else 702,
    )
    d.zone("region", (16, 18, 1048, 537), "Workload account", note="AWS Region")
    d.zone("eks", (38, 71, 1004, 330), cluster_name, "cluster", "region", icon="eks", supplied=existing)
    api = source == "Kubernetes API server"
    if api:
        d.zone("control", (60, 143, 294, 211), "Control plane", "compute", "eks")
        d.zone("capacity", (365, 124, 655, 255), "Worker compute", "compute", "eks")
    else:
        d.zone("capacity", (60, 124, 960, 255), "Workloads and observability components", "compute", "eks")
    d.zone(
        "collector",
        (379, 171, 619, 183),
        "ADOT Collector",
        "collector",
        "capacity",
        note="OpenTelemetry pipeline",
    )
    if health:
        d.node("source", "collector", (395, 214, 168, 100), source, detail, "agent")
        d.node("receiver", "collector", (582, 214, 181, 100), "Prometheus receiver", "Self-scrape", "agent")
        d.wire("source", "receiver", "self metrics", start="e", end="w")
        elbow(
            d,
            "receiver",
            "source",
            "scrape localhost:8888",
            340,
            start="s",
            end="s",
            at=(572, 335),
            control=True,
        )
        d.node(
            "export",
            "collector",
            (786, 214, 191, 100),
            "Remote write exporter",
            "After memory limiter",
            "agent",
        )
        d.wire("receiver", "export", "process", start="e", end="w")
        d.node(
            "operator",
            "capacity",
            (86, 219, 254, 72),
            "ADOT operator",
            "Reconciles collector resources",
            "operator",
        )
        a = d.port("operator", "e", 0.5)
        b = d.port("collector", "w", 0.5)
        d.wire(
            "operator",
            "collector",
            "reconciles",
            start="e",
            end="w",
            via=[(357, a[1]), (357, b[1])],
            control=True,
        )
    else:
        d.node("source", "control" if api else "capacity", (84, 228, 250, 76), source, detail)
        d.node(
            "receiver",
            "collector",
            (402, 229, 226, 73),
            "Filelog receiver" if logs else "Prometheus receiver",
            "Local /var/log/pods" if logs else "Scrapes metrics",
            "agent",
        )
        d.node(
            "export",
            "collector",
            (753, 229, 223, 73),
            "CloudWatch Logs exporter" if logs else "Remote write exporter",
            "Log records" if logs else "Prometheus samples",
            "agent",
        )
        elbow(d, "source", "receiver", "log records" if logs else "scraped metrics", 266, start="e", end="w")
        if not logs:
            elbow(
                d,
                "receiver",
                "source",
                "scrape request",
                334,
                start="s",
                end="s",
                sf=0.4,
                tf=0.54,
                at=(359, 328),
                control=True,
            )
        d.wire("receiver", "export", "process", start="e", end="w", at=(692, 257))
    d.node(
        "backend",
        "region",
        (715, 455, 280, 73),
        "CloudWatch Logs" if logs else "Managed Prometheus",
        "Configured log group" if logs else "AMP workspace",
        "cw" if logs else "amp",
    )
    elbow(d, "export", "backend", "write logs" if logs else "remote write", 431, at=(925, 433))
    if not logs:
        d.zone("supplied", (277, 586, 535, 93), "Existing dashboard workspace", "external", supplied=True)
        d.node("amg", "supplied", (301, 625, 482, 42), "Amazon Managed Grafana", "", "amg")
        d.wire(
            "amg", "backend", "query AMP", start="e", end="s", via=[(855, 646)], at=(895, 584), control=True
        )
    return d


def foundation():
    d = Diagram(
        "EKS cluster foundation",
        "The stack creates EKS compute, installs Cluster Autoscaler and enables Kubernetes control-plane logging in CloudWatch Logs.",
        515,
    )
    d.zone("region", (16, 18, 1048, 475), "Workload account", note="AWS Region")
    d.zone("eks", (39, 69, 1002, 265), "EKS cluster", "cluster", "region", icon="eks")
    d.zone("control", (60, 121, 305, 180), "Control plane", "compute", "eks")
    d.node("api", "control", (82, 190, 259, 70), "Kubernetes API", "API, audit and control-plane logs", "eks")
    d.zone("compute", (387, 121, 631, 180), "Worker capacity", "compute", "eks", icon="ec2")
    d.node("pods", "compute", (408, 190, 240, 70), "Pending pods", "Scheduling requests")
    d.node(
        "scaler", "compute", (747, 190, 244, 70), "Cluster Autoscaler", "Kubernetes controller", "operator"
    )
    d.wire("scaler", "pods", "watches pods", start="w", end="e", at=(698, 216), control=True)
    d.node("logs", "region", (82, 397, 259, 70), "CloudWatch Logs", "EKS control-plane log group", "cw")
    d.node("asg", "region", (738, 397, 262, 70), "EC2 Auto Scaling", "Worker node capacity", "ec2")
    d.wire("api", "logs", "publish logs", at=(265, 368))
    elbow(d, "scaler", "asg", "adjust desired capacity", 365, at=(902, 369), control=True)
    return d


def cost():
    d = Diagram(
        "Kubecost metrics and authenticated ingress",
        "Kubecost runs in the EKS cluster. AMP stores and serves its metrics. Route 53, ACM and Cognito support the application load balancer in front of the Kubecost service.",
        792,
    )
    d.zone("region", (16, 18, 1048, 752), "Workload account")
    d.zone("eks", (39, 73, 1002, 330), "EKS cost monitoring cluster", "cluster", "region", icon="eks")
    d.zone("ns", (61, 126, 955, 254), "kubecost namespace", "compute", "eks")
    d.node("prom", "ns", (82, 204, 242, 76), "Prometheus server", "Kubecost service account", "agent")
    d.zone("pod", (353, 178, 638, 179), "Cost analyzer pod", "collector", "ns")
    d.node("ui", "pod", (377, 243, 226, 77), "Kubecost cost analyzer", "Dashboard and cost model")
    d.node("proxy", "pod", (738, 243, 231, 77), "SigV4 proxy", "Signs AMP queries", "agent")
    d.wire("ui", "proxy", "query", start="e", end="w", at=(670, 273))
    d.node("amp", "region", (89, 461, 272, 72), "Managed Prometheus", "AMP workspace", "amp")
    elbow(d, "prom", "amp", "signed remote write", 429, at=(244, 431))
    d.wire(
        "proxy",
        "amp",
        "signed query",
        start="s",
        end="e",
        via=[(853.5, 429), (400, 429), (400, 497)],
        at=(653, 423),
        control=True,
    )
    d.zone("ingress", (40, 573, 1001, 170), "Dashboard ingress", "account", "region")
    d.node("zone", "ingress", (60, 635, 220, 75), "Amazon Route 53", "Existing global hosted zone", "dns")
    d.node("alb", "ingress", (340, 635, 224, 75), "Application LB", "HTTPS listener", "alb")
    d.node("auth", "ingress", (645, 635, 171, 75), "Cognito", "User pool", "cognito")
    d.node("cert", "ingress", (846, 635, 170, 75), "ACM", "TLS certificate", "acm")
    d.wire("zone", "alb", "DNS", start="e", end="w", at=(309, 663))
    d.wire("alb", "auth", "sign-in", start="e", end="w", at=(605, 663), control=True)
    elbow(
        d,
        "cert",
        "alb",
        "listener certificate",
        617,
        start="n",
        end="n",
        sf=0.75,
        tf=0.72,
        at=(741, 613),
        control=True,
    )
    elbow(d, "alb", "ui", "forward authenticated request", 548, start="n", end="s", at=(521, 548))
    return d


def multi():
    d = Diagram(
        "Multi-account EKS observability",
        "The pipeline deploys the production accounts in parallel and the monitoring account next. The existing Grafana workspace assumes cross-account IAM roles to query telemetry in the production accounts.",
        1030,
    )
    d.zone("pipeline-account", (17, 16, 1046, 100), "Pipeline account", "account", note="Deployment Region")
    d.node(
        "pipeline",
        "pipeline-account",
        (334, 49, 424, 50),
        "CDK delivery pipeline",
        "Production wave, then monitoring stage",
        "pipeline",
    )
    d.zone("prod1", (18, 181, 503, 499), "Production account 1", "account", note="AMP Region")
    d.zone("prod2", (558, 181, 504, 499), "Production account 2", "account", note="CloudWatch Region")
    for x, key, title in ((37, "p1", "AMP workload cluster"), (577, "p2", "CloudWatch workload cluster")):
        d.zone(key, (x, 235, 466, 206), title, "cluster", "prod1" if key == "p1" else "prod2", icon="eks")
    d.node("adot1", "p1", (56, 309, 203, 84), "ADOT for AMP", "Prometheus receiver", "agent")
    d.node("xr1", "p1", (279, 309, 204, 84), "ADOT X-Ray collector", "Application spans", "agent")
    d.node("adot2", "p2", (596, 306, 208, 93), "ADOT + Fluent Bit", "Metrics and pod logs", "agent")
    d.node("xr2", "p2", (822, 306, 202, 93), "ADOT X-Ray collector", "Application spans", "agent")
    d.node("amp", "prod1", (52, 492, 213, 81), "Managed Prometheus", "Regional AMP workspace", "amp")
    d.node("xray1", "prod1", (281, 492, 200, 81), "AWS X-Ray", "Regional traces", "xray")
    d.node("cw", "prod2", (596, 492, 208, 81), "Amazon CloudWatch", "Metrics and log groups", "cw")
    d.node("xray2", "prod2", (822, 492, 202, 81), "AWS X-Ray", "Regional traces", "xray")
    for a, b, label in (
        ("adot1", "amp", "remote write"),
        ("xr1", "xray1", "trace export"),
        ("adot2", "cw", "export"),
        ("xr2", "xray2", "trace export"),
    ):
        x, _ = d.port(b, "n", 0.5)
        elbow(d, a, b, label, 462, at=(x + 38, 469))
    elbow(d, "pipeline", "prod1", "deploy", 145, at=(250, 143), control=True)
    elbow(d, "pipeline", "prod2", "deploy", 145, at=(830, 143), control=True)
    d.zone("monitoring", (18, 785, 1044, 220), "Monitoring account", "account", note="Monitoring Region")
    d.zone("central-eks", (38, 838, 456, 143), "Central EKS cluster", "cluster", "monitoring", icon="eks")
    d.node(
        "gitops",
        "central-eks",
        (63, 893, 402, 62),
        "Argo CD and Grafana Operator",
        "Reconcile dashboard and data source resources",
        "operator",
    )
    d.zone(
        "workspace",
        (572, 838, 464, 144),
        "Existing Grafana workspace",
        "external",
        "monitoring",
        supplied=True,
    )
    d.node(
        "amg", "workspace", (597, 893, 414, 62), "Amazon Managed Grafana", "Cross-account data sources", "amg"
    )
    d.wire("gitops", "amg", "configure", start="e", end="w", at=(531, 917), control=True)
    d.node(
        "amp-role", "prod1", (53, 601, 427, 57), "AMP data source role", "AMPAccessForTrustedAMGRole", "iam"
    )
    d.node(
        "cw-role",
        "prod2",
        (596, 601, 427, 57),
        "CloudWatch data source role",
        "CWAccessForTrustedAMGRole",
        "iam",
    )
    for role, backends in (("amp-role", ("amp", "xray1")), ("cw-role", ("cw", "xray2"))):
        for fraction, backend in zip((0.25, 0.77), backends):
            elbow(
                d,
                role,
                backend,
                "query traces" if backend.startswith("xray") else "query telemetry",
                586,
                start="n",
                end="s",
                sf=fraction,
                control=True,
            )
    for role, tf, level in (("amp-role", 0.52, 718), ("cw-role", 0.61, 742)):
        elbow(
            d,
            "amg",
            role,
            "assume role",
            level,
            start="n",
            end="s",
            tf=tf,
            sf=0.34 if role == "amp-role" else 0.76,
            at=(431 if role == "amp-role" else 897, level - 7),
            control=True,
        )
    d.wire(
        "pipeline",
        "monitoring",
        "deploy monitoring stage",
        start="s",
        end="n",
        via=[(546, 152), (540, 152), (540, 770)],
        tf=0.5,
        control=True,
    )
    return d


def assistant():
    d = Diagram(
        "Where the pattern advisor runs",
        "The browser uses its bundled catalog. Separately, the assistant host starts a local MCP server. The assistant client sends its tool results to the configured model.",
        610,
    )
    d.zone("browser", (18, 20, 365, 565), "Browser", "external", note="Website")
    d.node(
        "request",
        "browser",
        (42, 100, 317, 70),
        "Plain-language chooser",
        "Pattern and dashboard preview",
        "user",
    )
    d.node("matcher", "browser", (42, 252, 317, 70), "Browser matcher", "Runs locally in the page", "agent")
    d.node("static", "browser", (42, 408, 317, 70), "Bundled pattern catalog", "Static website data", "stack")
    d.wire("request", "matcher", "description", at=(257, 214))
    d.wire("matcher", "static", "looks up matches", at=(263, 365))
    d.zone("host", (409, 20, 651, 354), "Assistant host", "compute", note="Workstation or Kiro Crew worker")
    d.node(
        "client", "host", (433, 108, 254, 79), "Assistant MCP client", "Claude Code, Codex or Kiro", "user"
    )
    d.node(
        "server",
        "host",
        (793, 108, 244, 79),
        "Local Node.js server",
        "eks-observability-patterns",
        "operator",
    )
    d.node("checkout", "host", (789, 263, 248, 76), "Repository checkout", "docs/patterns.json", "stack")
    d.wire("client", "server", "stdio", start="e", end="w", at=(741, 139))
    elbow(d, "server", "checkout", "reads catalog", 225, at=(963, 227))
    d.zone("provider", (409, 440, 651, 145), "Configured model provider", "external", supplied=True)
    d.node(
        "model",
        "provider",
        (437, 496, 381, 64),
        "Assistant model",
        "Receives conversation and tool results",
        "agent",
    )
    elbow(d, "client", "model", "model request with context", 398, at=(644, 402))
    return d


def catalogue():
    single_prefix = "single-new-eks-"
    models = {
        "existing-eks-awsnative-observability": cloudwatch(
            "CloudWatch on an existing EKS cluster",
            "Existing worker capacity",
            imported=True,
            trace="ADOT X-Ray collector",
            control=False,
        ),
        "existing-eks-mixed-observability": cloudwatch(
            "ADOT and CloudWatch on an existing EKS cluster",
            "Existing worker capacity",
            imported=True,
            mode="mixed",
            trace="ADOT X-Ray collector",
            control=False,
        ),
        "existing-eks-opensource-observability": prometheus(
            "Prometheus on an existing EKS cluster",
            "Existing worker capacity",
            "Kubernetes workloads",
            "Scrape endpoints and instrumented applications",
            imported=True,
            log_agent="Fluent Bit",
            control_logs=False,
        ),
        "multi-acc-new-eks-mixed-observability": multi(),
        "assistant-workflow": assistant(),
    }
    models.update(
        {
            single_prefix + k: v
            for k, v in {
                "cluster": foundation(),
                "awsnative-observability": cloudwatch(
                    "CloudWatch on a new EKS cluster", "Managed worker nodes"
                ),
                "automode-awsnative-observability": cloudwatch(
                    "CloudWatch on EKS Auto Mode", "Auto Mode node pools", trace=None
                ),
                "mixed-observability": cloudwatch(
                    "ADOT and CloudWatch on a new EKS cluster",
                    "Managed worker nodes",
                    mode="mixed",
                    trace="ADOT X-Ray collector",
                ),
                "awsnative-fargate-observability": cloudwatch(
                    "ADOT on EKS Fargate",
                    "Fargate profiles",
                    mode="mixed",
                    trace="ADOT X-Ray collector",
                    control=False,
                    fargate=True,
                ),
                "opensource-observability": prometheus(
                    "Prometheus and Grafana on a new EKS cluster",
                    "Managed node group",
                    "Kubernetes workloads",
                    "Scrape endpoints and instrumented applications",
                ),
                "automode-opensource-observability": prometheus(
                    "Observability on EKS Auto Mode",
                    "Auto Mode · system and general-purpose node pools",
                    "Kubernetes workloads",
                    "Scrape endpoints and instrumented applications",
                ),
                "graviton-opensource-observability": prometheus(
                    "Graviton workload observability",
                    "Graviton managed node group · Arm64",
                    "Workload pods on Graviton",
                    "Arm64 applications and node metrics",
                ),
                "fargate-opensource-observability": prometheus(
                    "Fargate metrics and pod logs",
                    "EKS Fargate profiles",
                    "Fargate workload pods",
                    "Application metrics and instrumented requests",
                    log_agent="Built-in Fluent Bit",
                    control_logs=False,
                ),
                "gpu-opensource-observability": prometheus(
                    "NVIDIA GPU telemetry",
                    "NVIDIA GPU managed node group",
                    "GPU workloads",
                    "NVIDIA DCGM Exporter",
                    log_agent="Fluent Bit",
                ),
                "inferentia-opensource-observability": prometheus(
                    "AWS Inferentia telemetry",
                    "Inferentia managed node group",
                    "Neuron workloads and exporter",
                    "Neuron device plugin and Neuron monitor",
                    log_agent="Fluent Bit",
                    control_logs=False,
                ),
                "cost-monitoring-ingress-observability": cost(),
            }.items()
        }
    )
    for stem, title, endpoint, detail in [
        (
            "apiserver",
            "Kubernetes API server metrics",
            "Kubernetes API server",
            "Authenticated metrics endpoint",
        ),
        ("nginx", "NGINX workload metrics", "NGINX exporter", "Prometheus metrics endpoint"),
        ("adotmetrics-collection", "Collector self-observability", "Self telemetry", "Metrics endpoint"),
    ]:
        models["existing-eks-" + stem + "-observability"] = extension(
            title, endpoint, detail, existing=True, health=stem.startswith("adot")
        )
        models[single_prefix + stem + "-opensource-observability"] = extension(
            title, endpoint, detail, health=stem.startswith("adot")
        )
    for stem, title, endpoint, detail in [
        ("java", "Java workload metrics", "Java workload", "JMX metrics endpoint"),
        ("istio", "Istio service mesh metrics", "Istio and Envoy", "Prometheus endpoints"),
        ("container-logs", "Container logs through ADOT", "Node log files", "Kubernetes pod logs"),
    ]:
        models[single_prefix + stem + "-opensource-observability"] = extension(
            title, endpoint, detail, logs=stem == "container-logs"
        )
    return models


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="check that committed SVGs match their source")
    args = parser.parse_args()
    models = catalogue()
    if not args.check:
        OUTPUT.mkdir(parents=True, exist_ok=True)
    stale = set(OUTPUT.glob("*.svg")) - {OUTPUT / (name + ".svg") for name in models}
    for name, drawing in models.items():
        path = OUTPUT / (name + ".svg")
        svg = drawing.svg_text()
        if args.check:
            if not path.exists() or path.read_text() != svg:
                stale.add(path)
        else:
            path.write_text(svg)
    if stale:
        sys.exit(
            "Unexpected or out-of-date architecture diagrams: " + ", ".join(sorted(p.name for p in stale))
        )
    print(f"{len(models)} architecture diagrams {'verified' if args.check else 'rendered'}.")


if __name__ == "__main__":
    main()
