#!/usr/bin/env bash
#
# This script will build the .rpm package for morio (the client)
# It is created for a CI environment, but should also run fine
# on a system that supports rpmbuild (or a Debian-based system
# with the rpm and librpmbuild9 packages installed)
#

# Source config variables
source config/cli.sh

# Ensure artifacts folder
OUTPUT_DIR="$MORIO_GIT_ROOT/local/artifacts/client/rpm"
mkdir -p $OUTPUT_DIR

# Check channel/component/environment
if [[ "$1" == "stable" || "$1" == "canary" || "$1" == "testing" ]]; then
  CHANNEL=$1
  if [[ "$1" == "stable" ]]; then
    MORIO_CONTAINER_TAG="v$MORIO_VERSION"
  else
    MORIO_CONTAINER_TAG="v$MORIO_VERSION-$CHANNEL"
  fi
  echo "Building morio.rpm package: $MORIO_FULL_VERSION (channel = $CHANNEL)"
else
  echo "Invalid distribution channel. Please specify one of: stable, canary, testing."
  exit 1
fi

# Set up rpmbuild working tree
RPM_BUILD_ROOT="$MORIO_GIT_ROOT/build-context-rpm"
sudo rm -rf $RPM_BUILD_ROOT
mkdir -p $RPM_BUILD_ROOT/{SPECS,SOURCES,BUILD,RPMS,SRPMS}

# Copy spec file and replace version placeholder
cp $MORIO_GIT_ROOT/pkgs/morio-client/linux/morio-client.spec $RPM_BUILD_ROOT/SPECS/
sed -i "s/__MORIO_VERSION__/${MORIO_VERSION}/g" $RPM_BUILD_ROOT/SPECS/morio-client.spec

# Build package for different architectures
for arch in amd64 arm64
do

  # Map Go arch names to RPM arch names
  if [ "$arch" = "amd64" ]; then
    RPM_ARCH="x86_64"
  elif [ "$arch" = "arm64" ]; then
    RPM_ARCH="aarch64"
  fi

  # Copy the client binary in place
  MORIO_BIN="$MORIO_GIT_ROOT/local/artifacts/client/bin/morio.linux-${arch}"
  if [ -f "$MORIO_BIN" ]; then
    echo "Copying client binary for ${arch}"
    # Assemble the file tree under a versioned subdirectory (required for the tarball)
    FILES_DIR="$RPM_BUILD_ROOT/SOURCES/morio-client-${MORIO_VERSION}"
    rm -rf $FILES_DIR
    mkdir -p $FILES_DIR
    cp -R $MORIO_GIT_ROOT/pkgs/morio-client/linux/* $FILES_DIR
    # Remove debian-specific files and .gitkeeps
    rm -rf $FILES_DIR/DEBIAN
    rm -f $FILES_DIR/morio-client.spec
    find $FILES_DIR -name ".gitkeep" -delete
    # Copy arch-specific binary
    cp "$MORIO_BIN" $FILES_DIR/usr/sbin/morio
    chmod +x $FILES_DIR/usr/sbin/morio
  else
    echo "Cannot locate client binary for ${arch}. Please build clients first."
    exit 1
  fi

  # Create the source tarball
  tar czf $RPM_BUILD_ROOT/SOURCES/morio-client-${MORIO_VERSION}.tar.gz \
    -C $RPM_BUILD_ROOT/SOURCES \
    morio-client-${MORIO_VERSION}

  # Build the package
  rpmbuild -bb \
    --target ${RPM_ARCH}-linux \
    --define "_topdir $RPM_BUILD_ROOT" \
    $RPM_BUILD_ROOT/SPECS/morio-client.spec

  if [ $? -eq 0 ]
  then
    # Move the resulting .rpm to the output dir
    find $RPM_BUILD_ROOT/RPMS/$RPM_ARCH -name "*.rpm" -exec mv {} $OUTPUT_DIR/ \;
    echo "Successfully built the morio-client.rpm package for $arch"
  else
    echo "Failed to build the morio-client.rpm package for $arch"
    exit 1
  fi

done

sudo rm -rf $RPM_BUILD_ROOT

echo ""
echo "✓ RPM created successfully!"
echo "  Location: ${OUTPUT_DIR}/"
echo ""
