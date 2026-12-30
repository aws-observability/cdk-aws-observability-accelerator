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
        "Kubecost writes and queries AMP. The Ingress requests a Cognito-authenticated ALB but names a missing Service. Load balancer and DNS reconciliation depend on resolving that backend (#225).",
        980,
    )
    d.zone("account", (16, 18, 1048, 828), "Workload account")
    d.zone("eks", (37, 72, 1006, 403), "EKS cost monitoring cluster", "cluster", "account", icon="eks")
    d.zone("ns", (58, 130, 965, 320), "kubecost namespace", "compute", "eks")
    d.node("prom", "ns", (77, 209, 206, 77), "Prometheus server", "Kubecost metrics", "agent")
    d.zone("pod", (309, 180, 385, 227), "Cost analyzer pod", "collector", "ns")
    d.node("ui", "pod", (330, 232, 341, 58), "Kubecost cost analyzer", "Dashboard and cost model")
    d.node("proxy", "pod", (330, 322, 341, 58), "SigV4 proxy", "Signs queries to AMP", "agent")
    d.node("svc", "ns", (739, 213, 260, 85), "Chart Service", "kubecost-cost-analyzer · 9090", "eks")
    d.node(
        "ingress", "ns", (739, 343, 260, 81), "Ingress kirk-ingress", "Upstream backend name mismatch", "eks"
    )
    d.wire("ui", "proxy", "query", at=(527, 311), control=True)
    elbow(d, "svc", "ui", "selects pods", 252, start="w", end="e", at=(704, 244), control=True)
    d.gap("ingress", "svc", "Backend unresolved (#225)")
    d.node("amp", "account", (127, 524, 302, 76), "Managed Prometheus", "AMP workspace", "amp")
    elbow(d, "prom", "amp", "signed remote write", 502, tf=0.18, at=(222, 499))
    d.wire(
        "proxy", "amp", "signed query", start="s", end="e", via=[(500.5, 562)], at=(525, 501), control=True
    )
    d.zone("viewer", (303, 865, 476, 94), "Dashboard client", "external", supplied=True)
    d.node("browser", "viewer", (324, 903, 431, 46), "User browser", "", "user")
    d.zone("access", (40, 662, 1000, 164), "Requested dashboard ingress", "account", "account")
    d.node("dns", "access", (58, 721, 213, 75), "Route 53", "Existing hosted zone", "dns")
    d.node("alb", "access", (332, 721, 221, 75), "Application LB", "Requested HTTPS listener", "alb")
    d.node("auth", "access", (631, 721, 177, 75), "Cognito", "User pool", "cognito")
    d.node("cert", "access", (836, 721, 179, 75), "ACM", "TLS certificate", "acm")
    d.wire("dns", "alb", "DNS alias", start="e", end="w", at=(301, 750), control=True)
    d.wire("alb", "auth", "sign-in", start="e", end="w", at=(590, 750), control=True)
    elbow(
        d, "cert", "alb", "listener certificate", 704, start="n", end="n", tf=0.8, at=(751, 698), control=True
    )
    elbow(d, "browser", "alb", "HTTPS if provisioned", 855, start="n", end="s", at=(554, 848))
    d.wire(
        "ingress",
        "alb",
        "requests load balancer",
        start="e",
        end="n",
        via=[(1029, 383.5), (1029, 621), (442.5, 621)],
        at=(903, 616),
        control=True,
    )
    return d


def kubecost_telemetry():
    d = Diagram(
        "Kubecost collectors and log delivery",
        "Chart Prometheus scrapes Kubecost over the internal Service. ADOT also writes cluster metrics to AMP, but its Kubecost job targets the ingress hostname on port 9003. The Ingress requests only ports 80 and 443 (#225). Fluent Bit and node-local ADOT filelog send logs separately.",
        695,
    )
    d.zone("account", (16, 18, 1048, 653), "Workload account", note="AWS Region")
    d.zone("eks", (37, 74, 1006, 385), "Managed-node EKS cluster", "cluster", "account", icon="eks")
    d.zone("cost", (58, 131, 269, 291), "kubecost namespace", "compute", "eks")
    d.node("svc", "cost", (76, 188, 231, 65), "Chart Service", "Cost metrics on port 9003")
    d.node("prom", "cost", (76, 324, 231, 67), "Prometheus server", "Signed remote write", "agent")
    d.zone("node", (345, 131, 678, 291), "Node hosting the ADOT Deployment", "compute", "eks")
    d.node(
        "target", "node", (363, 185, 266, 69), "ADOT scrape target", "Ingress hostname · HTTP 9003", "agent"
    )
    d.node("files", "node", (692, 188, 300, 65), "Container log files", "Local /var/log")
    d.node(
        "collector",
        "node",
        (363, 323, 266, 69),
        "ADOT Collector",
        "Prometheus and filelog receivers",
        "agent",
    )
    d.node("fluent", "node", (720, 323, 271, 69), "Fluent Bit", "DaemonSet on eligible nodes", "agent")
    d.wire("svc", "prom", "scraped samples", at=(246, 293))
    d.gap("collector", "target", "No listener on 9003")
    elbow(d, "files", "collector", "filelog reads", 284, sf=0.2, tf=0.76, at=(653, 279))
    elbow(d, "files", "fluent", "tail pod logs", 286, sf=0.78, at=(916, 284))
    d.node("amp", "account", (100, 552, 276, 70), "Managed Prometheus", "AMP workspace", "amp")
    d.node("adotlogs", "account", (426, 552, 264, 70), "CloudWatch Logs", "ADOT log group", "cw")
    d.node("fblogs", "account", (731, 552, 267, 70), "CloudWatch Logs", "Fluent Bit log groups", "cw")
    elbow(d, "prom", "amp", "remote write", 489, tf=0.25, at=(197, 493))
    elbow(d, "collector", "amp", "remote write", 482, sf=0.22, tf=0.75, at=(373, 476))
    elbow(d, "collector", "adotlogs", "export logs", 508, sf=0.8, at=(605, 509))
    elbow(d, "fluent", "fblogs", "log delivery", 508, at=(909, 505))
    return d


def dashboard_delivery():
    d = Diagram(
        "How dashboards reach Grafana",
        "Flux reads the dashboard repository. External Secrets reads the SSM parameter. The Grafana Operator uses the resulting Secret to configure the external workspace and its AMP, CloudWatch and X-Ray data sources.",
        773,
    )
    d.zone("remote", (20, 18, 480, 125), "Dashboard source", "external", supplied=True)
    d.node("git", "remote", (45, 66, 430, 55), "Git repository", "Dashboard manifests", "stack")
    d.zone("account", (20, 175, 1040, 425), "Workload account")
    d.node("ssm", "account", (593, 204, 419, 62), "Parameter Store", "Supplied Grafana credential", "ssm")
    d.zone("cluster", (40, 301, 1000, 280), "EKS cluster", "cluster", "account", icon="eks")
    d.node(
        "flux",
        "cluster",
        (62, 359, 269, 70),
        "Flux controllers",
        "GitRepository and Kustomization",
        "operator",
    )
    d.node(
        "resources",
        "cluster",
        (62, 474, 269, 72),
        "Grafana resources",
        "Instance, dashboards and data sources",
        "stack",
    )
    d.node(
        "eso",
        "cluster",
        (701, 359, 311, 70),
        "External Secrets Operator",
        "ExternalSecret and ClusterSecretStore",
        "operator",
    )
    d.node(
        "secret", "cluster", (701, 474, 311, 72), "Kubernetes Secret", "grafana-admin-credentials", "stack"
    )
    d.node(
        "operator", "cluster", (383, 474, 257, 72), "Grafana Operator", "Reconciles the resources", "operator"
    )
    elbow(d, "flux", "git", "fetch manifests", 163, start="n", end="s", at=(247, 162), control=True)
    d.wire("flux", "resources", "applies CRs", at=(239, 453), control=True)
    d.wire("operator", "resources", "watches", start="w", end="e", at=(357, 501), control=True)
    elbow(d, "eso", "ssm", "reads parameter", 284, start="n", end="s", at=(887, 285), control=True)
    d.wire("eso", "secret", "writes Secret", at=(911, 453), control=True)
    d.wire("operator", "secret", "reads", start="e", end="w", at=(671, 501), control=True)
    d.zone("external", (234, 614, 612, 110), "Supplied workspace", "external", supplied=True)
    d.node("amg", "external", (258, 663, 564, 46), "Amazon Managed Grafana", "", "amg")
    elbow(d, "operator", "amg", "configure dashboards and data sources", 602, at=(647, 603), control=True)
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


def agentic():
    d = Diagram(
        "AI agent tracing with Langfuse",
        "CDK provisions an EKS Auto Mode cluster. The agent and the Bifrost gateway export OTLP traces straight to Langfuse, with no shared collector. Model requests go through Bifrost to the fixture model by default, or to Amazon Bedrock.",
        585,
    )
    d.zone("region", (16, 18, 1048, 547), "Workload account", note="AWS Region")
    d.zone("eks", (37, 67, 1006, 358), "EKS Auto Mode cluster", "cluster", "region", icon="eks", note="Amazon EKS")
    d.zone("agents", (58, 130, 260, 205), "agents namespace", "compute", "eks")
    d.zone("gateway", (400, 130, 240, 205), "llm-gateway namespace", "compute", "eks")
    d.zone("tracing", (722, 130, 300, 205), "langfuse namespace", "compute", "eks")
    d.node("agent", "agents", (74, 178, 228, 62), "eks-sample-agent", "Strands agent and runbook tool", "agent")
    d.node("fixture", "agents", (74, 262, 228, 62), "fixture-model", "Default deterministic model")
    d.node("bifrost", "gateway", (416, 178, 208, 62), "Bifrost", "LLM gateway", "operator")
    d.node("langfuse", "tracing", (738, 178, 268, 62), "Langfuse", "Self-hosted or your project", "stack")
    d.node("eso", "eks", (738, 352, 268, 58), "External Secrets", "Syncs the Langfuse keys", "operator")
    d.node("bedrock", "region", (416, 480, 208, 62), "Amazon Bedrock", "Configured model only", "model")
    d.node("secrets", "region", (738, 480, 268, 62), "AWS Secrets Manager", "Langfuse API keys", "key")
    d.wire("agent", "bifrost", "model request", start="e", end="w", at=(359, 183))
    d.wire("bifrost", "fixture", "fixture mode", start="s", end="e", via=[(520, 293)], at=(460, 286))
    d.wire("bifrost", "bedrock", "Bifrost mode", start="s", end="n", sf=0.75, tf=0.75, at=(572, 455))
    d.wire("agent", "langfuse", "agent and tool spans", start="n", end="n", via=[(188, 114), (872, 114)], at=(545, 108))
    d.wire("bifrost", "langfuse", "OTLP spans", start="e", end="w", at=(681, 201))
    d.wire("secrets", "eso", "read keys", start="n", end="s", at=(930, 450), control=True)
    d.wire("eso", "langfuse", "Kubernetes Secrets", start="n", end="s", at=(938, 300), control=True)
    return d


def agent_sessions():
    d = Diagram(
        "Agent sessions in CloudWatch Omni",
        "Two agent replicas export OTLP spans tagged with session.id to the X-Ray OTLP endpoint through EKS Pod Identity. The spans land in a custom log group that the supplied Omni space groups into Agent sessions. Model requests still go through Bifrost, as in the base pattern.",
        600,
    )
    d.zone("region", (16, 18, 1048, 560), "Workload account", note="AWS Region")
    d.zone("eks", (37, 67, 1006, 250), "EKS Auto Mode cluster", "cluster", "region", icon="eks", note="Amazon EKS")
    d.zone("agents", (58, 121, 964, 175), "agents namespace", "compute", "eks")
    d.node("svc", "agents", (77, 178, 220, 64), "Agent Service", "POST /invoke with session_id")
    d.node("pod1", "agents", (380, 150, 262, 60), "Agent pod 1", "ADOT Python", "agent")
    d.node("pod2", "agents", (380, 222, 262, 60), "Agent pod 2", "ADOT Python", "agent")
    d.wire("svc", "pod1", "turn 1", start="e", end="w", via=[(338, 210), (338, 180)], at=(359, 172))
    d.wire("svc", "pod2", "turn 2", start="e", end="w", via=[(338, 210), (338, 252)], at=(359, 274))
    d.node("xray", "region", (380, 370, 262, 64), "AWS X-Ray", "OTLP traces endpoint", "xray")
    d.node("spans", "region", (380, 480, 262, 64), "CloudWatch Logs", "Spans log group", "cw")
    d.wire("pod2", "xray", "spans with session.id", start="s", end="n", at=(590, 345))
    d.wire("pod1", "xray", "spans with session.id", start="e", end="e", via=[(680, 180), (680, 402)])
    d.wire("xray", "spans", "write spans", start="s", end="n", at=(570, 463))
    d.zone("space", (690, 430, 350, 135), "Omni space", "external", supplied=True, note="Space owner")
    d.node("sessions", "space", (710, 480, 310, 64), "Agent sessions", "Traces grouped by session.id", "cw")
    d.wire("spans", "sessions", "read", start="e", end="w", at=(676, 514))
    return d


def network_flows():
    d = Diagram(
        "Pod-to-pod flows in Network Flow Monitor",
        "An option of the AWS-native pattern. The Network Flow Monitor agent add-on on each node publishes flow metrics with EKS Pod Identity to a scope and cluster monitor. The EKS console and the Network Flow Monitor API read them.",
        525,
    )
    d.zone("region", (16, 18, 1048, 490), "Workload account", note="AWS Region")
    d.zone("eks", (37, 67, 1006, 260), "EKS observability cluster", "cluster", "region", icon="eks", note="Amazon EKS")
    d.zone("compute", (58, 121, 964, 186), "Managed worker nodes", "compute", "eks", icon="ec2")
    d.node("pods", "compute", (80, 190, 250, 70), "Workload pods", "Pod-to-pod TCP traffic")
    d.node("nfm-agent", "compute", (440, 190, 260, 70), "Flow monitor agent", "DaemonSet add-on", "agent")
    d.node("identity", "compute", (780, 190, 220, 70), "EKS Pod Identity", "Publish-only IAM role", "operator")
    d.wire("pods", "nfm-agent", "observes flows", start="e", end="w", at=(395, 217))
    d.wire("identity", "nfm-agent", "IAM role", start="w", end="e", at=(740, 217), control=True)
    d.node("monitor", "region", (430, 400, 280, 64), "Network Flow Monitor", "Scope and cluster monitor", "cw")
    d.node("console", "region", (810, 400, 220, 64), "EKS console", "Service map and flows", "eks")
    d.wire("nfm-agent", "monitor", "publish flow metrics", start="s", end="n", at=(570, 352))
    d.wire("monitor", "console", "top contributors", start="e", end="w", at=(760, 424))
    return d


def omni_onboarding():
    d = Diagram(
        "Omni onboarding for one namespace",
        "An option of the AWS-native patterns. Two OpenTelemetry-instrumented services send OTLP to the CloudWatch agent, which delivers traces, metrics and logs to CloudWatch. The supplied Omni space reads them.",
        530,
    )
    d.zone("region", (16, 18, 1048, 490), "Workload account", note="AWS Region")
    d.zone("eks", (37, 67, 1006, 265), "EKS observability cluster", "cluster", "region", icon="eks", note="Amazon EKS")
    d.zone("sample", (58, 121, 640, 190), "omni-sample namespace", "compute", "eks")
    d.zone("agentns", (720, 121, 302, 190), "amazon-cloudwatch", "compute", "eks")
    d.node("traffic", "sample", (74, 178, 190, 62), "omni-traffic", "Bounded CronJob")
    d.node("frontend", "sample", (286, 178, 190, 62), "omni-frontend", "OpenTelemetry SDK")
    d.node("backend", "sample", (498, 178, 190, 62), "omni-backend", "OpenTelemetry SDK")
    d.node("cwagent", "agentns", (740, 178, 262, 62), "CloudWatch agent", "OTLP endpoint", "agent")
    d.wire("traffic", "frontend", "GET /", start="e", end="w")
    d.wire("frontend", "backend", "GET /api/item", start="e", end="w")
    elbow(d, "frontend", "cwagent", "OTLP HTTP :4318", 285, end="s", tf=0.25, at=(487, 280))
    elbow(d, "backend", "cwagent", "OTLP HTTP :4318", 285, end="s", tf=0.25)
    d.node("cloudwatch", "region", (740, 400, 262, 64), "Amazon CloudWatch", "Spans, metrics and logs", "cw")
    d.wire("cwagent", "cloudwatch", "traces, metrics, logs", start="s", end="n", sf=0.75, tf=0.75, at=(850, 372))
    d.zone("space", (330, 355, 370, 130), "Omni space", "external", supplied=True, note="Space owner")
    d.node("omni", "space", (350, 400, 320, 64), "CloudWatch Omni", "Service map, traces, logs", "cw")
    d.wire("cloudwatch", "omni", "read", start="w", end="e", at=(705, 424))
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
        "grafana-dashboard-delivery": dashboard_delivery(),
        "kubecost-telemetry": kubecost_telemetry(),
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
                "agentic-observability": agentic(),
                "agentic-omni-sessions": agent_sessions(),
                "awsnative-network-flow-monitor": network_flows(),
                "awsnative-omni-onboarding": omni_onboarding(),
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
