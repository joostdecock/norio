#!/usr/bin/env bash
# Source config variables
source config/cli.sh
#
# Check that an environment was specified
if [ -z "$2" ];
then
  echo ""
  echo "No target environment specified."
  echo "Please specify one of 'stable', 'vanary', 'testing', or 'dev'."
  echo ""
  echo "Example: npm run build:oci.api canary"
  echo ""
  RELEASE_CHANNEL="dev"
  RELEASE_CHANNEL_TAG="dev"
  NAMESPACE="devmorio"
  TAG_SUFFIX=""
  EXTRA_OPTIONS=""
  exit 1
else
  if [ "stable" == $2 ]
  then
    echo ""
    echo "Building container in channel: stable"
    echo ""
    RELEASE_CHANNEL="stable"
    RELEASE_CHANNEL_TAG="latest"
    NAMESPACE="itsmorio"
    TAG_SUFFIX=""
    EXTRA_OPTIONS=""
  elif [ "canary" == $2 ]
  then
    echo ""
    echo "Building container in channel: canary"
    echo ""
    RELEASE_CHANNEL="canary"
    RELEASE_CHANNEL_TAG="canary"
    NAMESPACE="itsmorio"
    TAG_SUFFIX="-canary"
    EXTRA_OPTIONS=""
  elif [ "testing" == $2 ]
  then
    echo ""
    echo "Building container in channel:  testing"
    echo ""
    RELEASE_CHANNEL="testing"
    RELEASE_CHANNEL_TAG="testing"
    NAMESPACE="itsmorio"
    TAG_SUFFIX="-testing"
    EXTRA_OPTIONS="--tag $NAMESPACE/$1:$MORIO_VERSION_TAG-$(git rev-parse HEAD) "
  else
    echo ""
    echo "Building container for Morio development environment."
    echo ""
    RELEASE_CHANNEL="dev"
    RELEASE_CHANNEL_TAG="dev"
    NAMESPACE="itsmorio"
    TAG_SUFFIX="-dev"
    EXTRA_OPTIONS=""
  fi
fi

# Check that a name was passed of which container to build
if [ -z "$1" ];
then
  echo "Please specify which container to build as a parameter to this script. Eg:"
  echo "build-container.sh api"
  exit 0
else
  # Container to build
  CONTAINER="$1"

  if [ "core" == $1 ]
  then
    TITLE="Morio Core"
    DESCRIPTION="The Morio core service"
  elif [ "api" == $1 ]
  then
    TITLE="Morio API"
    DESCRIPTION="The Morio REST API"
  elif [ "ui" == $1 ]
  then
    TITLE="Morio UI"
    DESCRIPTION="The Morio web interface"
  elif [ "tap" == $1 ]
  then
    TITLE="Morio Tap"
    DESCRIPTION="The Morio stream processing service"
  else
    echo ""
    echo "Image to build is not recognized: $1"
    echo "Please specify one of 'api', 'core', 'tap', or 'ui'."
    echo ""
    echo "Example: npm run build:oci.api canary"
    echo ""
    exit 1
  fi

  # Keep coverage reports out of the build
  cd $MORIO_GIT_ROOT/$1
  sudo rm -rf ./coverage

  # Now build the container
  tar -ch . | docker build \
    --build-arg CACHEBUST=$(date +%s) \
    --file Containerfile.$RELEASE_CHANNEL \
    --tag $NAMESPACE/$CONTAINER:$RELEASE_CHANNEL_TAG \
    --tag $NAMESPACE/$CONTAINER:$MORIO_VERSION_TAG$TAG_SUFFIX \
    --label "org.opencontainers.image.authors=services@cert.europa.eu" \
    --label "org.opencontainers.image.created=$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    --label "org.opencontainers.image.description=$DESCRIPTION" \
    --label "org.opencontainers.image.documentation=https://morio.it/" \
    --label "org.opencontainers.image.license=EUPL" \
    --label "org.opencontainers.image.revision=$(git rev-parse HEAD)" \
    --label "org.opencontainers.image.source=https://codeberg.org/certeu/morio" \
    --label "org.opencontainers.image.title=$TITLE" \
    --label "org.opencontainers.image.url=https://hub.docker.com/r/itsmorio/$1" \
    --label "org.opencontainers.image.vendor=CERT-EU" \
    --label "org.opencontainers.image.version=$MORIO_VERSION_TAG" \
    $EXTRA_OPTIONS \
    -
fi

