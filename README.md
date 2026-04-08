# Morio

> [!Warning]
>
> ##### Morio is currently early-access alpha code.
>
> We are building this in the open, so feel free to look around,
> try it out, or [leave feedback](https://codeberg.org/certeu/morio/issues).
>
> That being said, you probably don't want to run this in production yet.

## What is Morio?

Morio is doing a lot, and we should probably make an effort to explain that.

For now, please bear with us. If you have questions, feel free to [reach 
out](https://codeberg.org/certeu/morio/issues).

## Current status

Morio is **alpha code and under active development**.
It is not ready to handle your production workloads, and likely won't be for a
while.

## What's with the name?

Right from the start, we needed a name. To create a repository for example, we
need to give it a name.
I was mulling it over one weekend, and landed on **morio**. Here's why:

**It's a _data plumbing_ project**

Making sure data flows from every little place where it's generated to your
data lake is the data equivalent of plumbing. It's not very sexy, but it is
very important. See how you fair when the drain in your kitched gets clogged,
or worse, your toilet.

Plumbing is not sexy or cool, so we borrow some cool from the world's most
beloved plumber: **Mario**. This is Morio, not Mario. But it's a good reminder
that plumbers rock.

**More data in, more value out**

Another way to explain the **morio** name is to read it as **More IO**. If we
can make it easy (and affordable) to stream more data, we can get more value
out of that stream.

## Components

Morio is a collection of various components that are pre-configured to work
together.

### API

Morio is an API-first project. Everything you can configure in Morio can be
configured through its management API.

The `api` folder holds that API.

### Broker (RedPanda)

The main ingestion of data in Morio is handled by RedPanda, which exposes a
Kafka-compatible API.

### Cache (ValKey)

Morio can (optionally) cache and visualize (recent) data that passes through
the broker.

### Certificate Authority (SmallStep CA)

We require encryption, and thus need X.509 certificates. Morio provides its own
Certificate Authority (CA) based on SmallStep.

Clients also use mTLS for authentication to the broker.

### Clients

Morio provides a client package for Linux, MacOs, and Windows. Apart from the
morio client binary, the package also bundles various agents, which are
preconfigured instances of filebeat, metricbeat, and
audibeat. On windows, the client also includes winlogbeat.

### Connector (Vector)

The connector service is used to route and transform data inside Morio.

### Console (RedPanda)

The console service is the management UI for the RedPanda broker.

### Core

Morio core (for COnfig REsolution) is responsible for turning your high-level
Morio settings into the detailed configuration required for the various
components.

It is also responsible for container orchestration.

Note that core is not exposed to users. Instead, it will be called internally
by the API over the internal Docker network.

### Database (Rqlite)

Morio comes with its own database service, powered by [Rqlite](https://rqlite.io/).

### EdA (NodeRED)

Morio's Event-driven Automation service (EdA) is a pre-configured instance
of [Node-RED](https://nodered.org/) which you can hook up to the broker service
with minimal config to unlock event-driven automation.

### Proxy (Traefik)

Traefik is an edge router and is used as reverse proxy inside Morio.

### SNMP Proxy (Prometheus)

The SNMP proxy service brings support for fetching SNMP data to Morio.

### SNMP Traps (Zabbix)

The SNMP traps service adds support for receiving SNMP traps.

### Tap

The tap service provides stream processing capabilities without having to run
your owns tream processing infrastructure.

### UI

The Morio UI provides a web interface to interact with and configure Morio.
The `ui` folder holds that web interface.

### Watcher (Heartbeat)

The watcher service is an instance of Elastic Hearbeat, and runs healtchecks
inside Morio.

## Getting started

First clone this repository:

```
git clone git@codeberg.org:certeu/morio.git
```

Then, enter the newly created `morio` folder and run the kickstart script:

```
cd morio
npm run kickstart
```

This will setup dependencies, and get your repository in a state that is ready to go.

To start the development environment, you first need to build the various container images:

```
npm run build:dev
```

Then you can run:

```
npm run dev
```

See below for more details.

## Development environment setup

Here are some notes on what it takes to setup Morio. This is for a Debian based system.

### Install depedencies

To develop Morio, we'll need docker and git.
We'll also add vim as our editor, and curl which we'll use to test things:

```sh
sudo apt-get install git docker.io vim curl
```

We will also need NodeJS. I recommend using nvm to install it: https://github.com/nvm-sh/nvm

We will be using NodeJS 22, specifically the LTS release known as jod. So install it:

```
nvm install lts/jod
```

### Clone repository

Via SSH:

```
git clone git@codeberg.org:certeu/morio.git
```

Or via HTTPS:

```
git clone https://codeberg.org/centeu/morio.git
```

### Run kickstart

Enter the root of the repository and run:

```
npm run kickstart
```

This will install all (node) dependencies, and setup some repository specific things.

### Rights to the docker socket

To run the development environment, we'll be starting containers. This requires access to the docker socket.
Typically, you can grant yourself access by adding your user to the `docker` group:

```
sudo usermod -aG docker $USER
```

You will need to log out and back in for this change to take effect.
Alternatively, `newgrp docker` will work too.

### Build the containers

The development environment will start (the development version of) a couple of containers.
Before we can do that, we need to build them:

```
npm run build:dev
```

### Permissions

The `morio-ui` container will need write access to the `ui/.next` folder.
For a quick fix you can run `mkdir ui/.next && chmod 777 ui/.next` in the
repository root.

### Start the development environment

In the repository root run:

```
npm run dev
```

You probably want to keep an eye on the docker logs of core to see what's going on:

```
docker logs -f core
```

Or, to format the logs nicely, install pino-pretty:

```
npm i -G pino-pretty
```

Then pipe the logs into it, stripping some of the fields we don't care about:

```
docker logs -f core | pino-pretty --ignore pid,time,hostname
```
