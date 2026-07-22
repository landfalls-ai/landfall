{{/*
Common helpers for the Situ umbrella chart.
*/}}

{{/* Chart name/version label value. */}}
{{- define "situ.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Standard labels applied to every object. `svc` (the service name) is passed in
by callers that render per-service objects.
*/}}
{{- define "situ.labels" -}}
app.kubernetes.io/name: {{ .svc | default .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/part-of: situ
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ include "situ.chart" . }}
{{- end -}}

{{/* Selector labels (stable across upgrades — no version/chart labels). */}}
{{- define "situ.selectorLabels" -}}
app.kubernetes.io/name: {{ .svc }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{/*
Effective per-service config: serviceDefaults deep-merged UNDER the service's
own overrides. Usage: {{- $svc := merge (deepCopy $cfg) (deepCopy $.Values.serviceDefaults) -}}
(merge gives precedence to the first/destination map, so overrides win).
*/}}
