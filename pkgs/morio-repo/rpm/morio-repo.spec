Name:           morio-repo
Version:        __MORIO_VERSION__
Release:        1%{?dist}
Summary:        Adds the Morio RPM repository and GPG key
License:        See LICENSE
URL:            https://morio.it
Source0:        %{name}-%{version}.tar.gz
BuildArch:      noarch

Requires:       curl

%description
Install this package to set up the Morio RPM repository.
This allows you to install a Morio node or client and
get its updates via the OS package manager.

%prep
%setup -q

%install
cp -r %{_builddir}/morio-repo-%{version}/* %{buildroot}/

%files
%dir /etc/yum.repos.d
/etc/yum.repos.d/morio.repo
/etc/yum.repos.d/elastic-9-morio.repo
%dir /etc/pki/rpm-gpg
/etc/pki/rpm-gpg/morio.asc
/etc/pki/rpm-gpg/elastic-9-morio.asc

%post
# Import GPG keys
rpm --import /etc/pki/rpm-gpg/morio.asc
rpm --import /etc/pki/rpm-gpg/elastic-9-morio.asc

# Update package metadata
dnf makecache || true
