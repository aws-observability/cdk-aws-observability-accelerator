"""Read-only EKS runbook facts used by the sample agent's only tool.

The data is static so every request produces the same tool span and the same answer,
and the tool can never change cluster state.
"""

from __future__ import annotations

RUNBOOK: dict[str, str] = {
    "pod-crashloop": (
        "CrashLoopBackOff: run `kubectl describe pod` and `kubectl logs --previous`, "
        "check the container's exit code and its memory limit, then fix the image or configuration."
    ),
    "image-pull": (
        "ImagePullBackOff: confirm the image tag exists, that the node role or pull secret can read the "
        "registry, and that the subnet has a route to Amazon ECR."
    ),
    "pending-pod": (
        "Pending pod: read the scheduler events; on EKS Auto Mode check NodePool limits and that the "
        "requests fit an allowed instance type."
    ),
    "dns": (
        "DNS failures: check CoreDNS pods and logs, the cluster DNS service IP, and network policies "
        "that block UDP and TCP port 53."
    ),
}

DEFAULT_TOPIC = "pod-crashloop"

KEYWORDS: dict[str, tuple[str, ...]] = {
    "pod-crashloop": ("crash", "restart", "backoff", "oom"),
    "image-pull": ("image", "pull", "registry", "ecr"),
    "pending-pod": ("pending", "schedul", "capacity", "nodepool"),
    "dns": ("dns", "resolve", "coredns", "lookup"),
}
