Name:           morio-client
Version:        __MORIO_VERSION__
Release:        1%{?dist}
Summary:        Collects and ships observability data to a Morio collector
License:        See LICENSE
URL:            https://morio.it
Source0:        %{name}-%{version}.tar.gz

# We do not specify an architecture here, instead we specify
# it with the --target flag when running the build.
# That is because we build for both amd64 (x86_64) and arm64 (aarch64)
# as we bundle the Morio client binary compiled for the relevant architecture.

Requires:       auditbeat >= 8.12
Requires:       filebeat >= 8.12
Requires:       metricbeat >= 8.12
Requires:       systemd

# The Morio client binaries are pre-stripped at compile time
# We disable rpmbuild's automatic stripping to avoid cross-arch strip errors
%global __strip /bin/true
%global __brp_strip /bin/true
%global __brp_strip_static_archive /bin/true
%global __brp_strip_comment_note /bin/true

%description
The Morio client collects and ships observability data to a Morio collector.
Deploy this Morio client (based on Elastic Beats) on your endpoints,
and collect their data on one or more centralized Morio instances
for analysis, further processing, downstream routing & filtering,
or event-driven automation.

%prep
%setup -q

%install
# Copy our files into the buildroot
cp -r %{_builddir}/morio-client-%{version}/* %{buildroot}/

# We need to list every file/folder that goes into the package
%files
# Folders
%dir /etc/morio
%dir /etc/morio/audit
%dir /etc/morio/audit/modules.d
%dir /etc/morio/audit/module-templates.d
%dir /etc/morio/audit/rules.d
%dir /etc/morio/audit/rule-templates.d
%dir /etc/morio/default.vars.d
%dir /etc/morio/logs
%dir /etc/morio/logs/inputs.d
%dir /etc/morio/logs/input-templates.d
%dir /etc/morio/logs/modules.d
%dir /etc/morio/logs/module-templates.d
%dir /etc/morio/metrics
%dir /etc/morio/metrics/modules.d
%dir /etc/morio/metrics/module-templates.d
%dir /etc/morio/vars.d
%dir /usr/share/man
%dir /usr/share/man/man1
# Config
%config(noreplace) /etc/morio/morio.yml
%config(noreplace) /etc/morio/audit/config-template.yml
%config(noreplace) /etc/morio/logs/config-template.yml
%config(noreplace) /etc/morio/metrics/config-template.yml
# Client vars
/etc/morio/default.vars.d/MORIO_TICK
# Documentation
/etc/morio/audit/modules.d/README.md
/etc/morio/audit/module-templates.d/README.md
/etc/morio/audit/rules.d/README.md
/etc/morio/audit/rule-templates.d/README.md
/etc/morio/logs/inputs.d/README.md
/etc/morio/logs/input-templates.d/README.md
/etc/morio/logs/modules.d/README.md
/etc/morio/logs/module-templates.d/README.md
/etc/morio/metrics/modules.d/README.md
/etc/morio/metrics/module-templates.d/README.md
/usr/share/man/man1/morio.1
# Client binary
/usr/sbin/morio
# Systemd unit files
/etc/systemd/system/morio-audit.service
/etc/systemd/system/morio-logs.service
/etc/systemd/system/morio-metrics.service

%post
# Enable the systemd services
systemctl daemon-reload || true
systemctl enable morio-audit
systemctl enable morio-logs
systemctl enable morio-metrics
