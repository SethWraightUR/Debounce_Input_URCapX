# Input Debouncer URCap

The Input Debouncer is a URCapX for PolyScope X that creates a **debounced version of a digital input**. A debounced input is a boolean variable that follows the physical input only after the input has stayed in the same state for a set time. This filters out short spikes and contact bounce, so a program does not react to noise.

For each digital input you select, the URCap creates a global boolean variable (for example `db_DI_0`). You use that variable in your program in place of the raw input, for example in an **If** condition or a **Wait** expression.

The version is 1.0.0.

## Contents

- [Requirements](#requirements)
- [Using the Input Debouncer](#using-the-input-debouncer)
- [How debouncing works](#how-debouncing-works)
- [Monitoring inputs in the sidebar](#monitoring-inputs-in-the-sidebar)
- [Troubleshooting](#troubleshooting)
- [Building and installing](#building-and-installing)
- [Development](#development)
- [License](#license)

## Requirements

- PolyScope X with URCapX support, on a robot or in URSim (the PolyScope X simulator).
- To build the URCap from source: Node.js 20.19+, 22.12+, or 24+, and npm.
- This repository must be used **inside the PolyScope X SDK**. Outside the SDK, the build and install scripts cannot find the files they need and will not run properly (see [Building and installing](#building-and-installing)).

## Using the Input Debouncer

### 1. Add the node to a program

Add the **Input Debouncer** application node to your program, in the same way as other application nodes. The node shows a title, **Debounced Inputs:**, and a **?** help button.

Select **?** at any time to show a short summary of the instructions. Select it again to hide them.

### 2. Choose the inputs to debounce

The node lists the digital inputs available on the robot, grouped under headings such as Control Box - Digital I/O, Control Box - Configurable I/O, and the tool I/O. Each row has four columns:

| Column | What it does |
| --- | --- |
| **Input** | The name of the physical input, for example `DI 0`. |
| **Debounce** | Tick to debounce this input. Ticking it creates the variable. Unticking it removes the variable. |
| **Variable name** | The name of the boolean variable that holds the debounced state. |
| **Time (s)** | The debounce time in seconds. |

Only inputs that are ticked are debounced. Other inputs are ignored and have no variable.

### 3. Name the variable (optional)

Each variable gets a default name with the prefix `db_`. Duplicate names automatically include the source, so they stay unique. To use your own name, edit the **Variable name** field and click outside it to save.

A variable name:

- must start with a letter,
- may contain only letters, digits, and underscores,
- must not be longer than 1024 characters, and
- must not already be used by another variable in PolyScope X.

If the name breaks one of these rules, the field shows an error and the name is not saved. Renaming a debounced input also updates every program reference to it.

### 4. Set the debounce time (optional)

The default debounce time is **0.05 s**. Enter a new value in seconds in the **Time (s)** field and leave the field to save it. Use a number of zero or more. Decimal values such as `0.2` are allowed. A value that is negative or is not a number shows an error and is not saved.

A longer time filters out longer bounces, but the debounced variable also reacts later to real changes.

### 5. Filter the list by source (optional)

When inputs come from more than one source, an **Show inputs from** filter appears above the list. Tick **All sources**, or tick individual sources, to choose which inputs are listed. The filter only changes what is shown: it does not turn debouncing on or off, and it is saved with the program.

### 6. Use the debounced variable

Use the variable in your program the same way as any other boolean variable, for example as the condition of an **If** node or in an expression. Because it is a PolyScope X variable, it is also listed with the other variables.

### Unavailable inputs

If a debounced input is no longer available (for example, the signal was removed from the configuration), its row appears in an **Unavailable inputs** section. The debounced variable is then not defined in the program, and a comment in the generated script says so. To clean up, untick the row.

## How debouncing works

When the program starts, the Input Debouncer:

1. Creates a global boolean variable for each debounced input, starting at the input's current state.
2. Starts a background thread that checks every debounced input on each control cycle.

For each input, the thread works like this:

- When the input changes state, a timer restarts from zero.
- While the input stays in its new state, the timer runs.
- Once the input has stayed in its new state for the debounce time, the variable is set to that state.
- If the input changes back before the debounce time passes, the timer restarts and the variable does not change.

The result is that the variable only changes for input changes that last at least the debounce time.

**Important:** the debouncing thread runs as part of the program that contains the Input Debouncer node. The variables only update while that program is running. When the program is stopped or paused, the variables keep their last value.

## Monitoring inputs in the sidebar

The Input Debouncer includes a sidebar item called **Debounce Monitor**, which shows the state of each debounced input.

To turn it on, go to **Application > Sidebar** and activate **Debounce Monitor**.

The monitor shows one row per debounced input, with three columns:

| Column | Meaning |
| --- | --- |
| **Input** | The input name and its variable name. |
| **Actual** | The state of the physical input, before debouncing (High, Low, or `-` if not yet known). |
| **Debounced** | The state of the debounced variable (High, Low, or `-`). |

While the program is stopped or paused, the monitor shows the message *Only available while program is running*, and the **Debounced** column shows `-`, because the variable is no longer updated.

If no inputs are debounced, the monitor shows a message that tells you to tick **Debounce** for an input in the Input Debouncer node.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The node says *No digital inputs are available.* | The robot or URSim does not report any boolean input signals. Check that the simulator or robot is running and that the I/O is configured. |
| The debounced variable never changes | The program that contains the node must be running. Check the **Debounced** column in the sidebar. |
| *Variable name is already in use* | Another variable in PolyScope X has that name. Choose a different name. |
| *Variable name must start with a letter...* | Use only letters, digits, and underscores, and start with a letter. |
| *Time must be a number* or *Time cannot be negative* | Enter a number of zero or more. |
| An input appears under **Unavailable inputs** | The signal no longer exists. Untick it to remove the variable. |
| The sidebar says *Only available while program is running* | Start the program. The debounced states are only updated during a run. |

## Building and installing

These steps build the URCap as a `.urcapx` file and install it on URSim or on a robot.

### 1. Work inside the PolyScope X SDK

This project must be used inside the PolyScope X SDK, which provides the files the build and install scripts depend on, such as `../manifest-spec-19.11.25.json`. Run every command below from inside the SDK, with this project in its place. Running the project on its own, outside the SDK, will not work properly.

### 2. Install dependencies

From the project root (`input_debouncer/`):

```shell
npm install
```

This also installs the frontend dependencies in `input_debouncer-frontend/`.

### 3. Build

```shell
npm run build
```

This builds the frontend and packages it. The URCap is written to:

```text
target/input_debouncer-1.0.0.urcapx
```

### 4. Install

To install on URSim (start the simulator first):

```shell
npm run install-urcap
```

To install on a robot, use the robot's IP address:

```shell
npm run install-urcap -- --host <robot_ip_address>
```

To remove the URCap from the simulator or robot, run `npm run delete-urcap`.

## Development

| Command | Purpose |
| --- | --- |
| `npm run build` | Clean, build, and package the URCap. |
| `npm run build-frontend` | Build only the frontend. |
| `npm test` | Run the frontend unit tests in headless Chrome. |
| `npm run lint` | Run the linter for the frontend. |
| `npm run start` | Start the frontend development server. |

**Tests:** `npm test` uses Chrome or Chromium. If `CHROME_BIN` is not set, it uses `/usr/bin/chromium` or `/usr/bin/chromium-browser` when present.

**Project layout:**

```text
input_debouncer/
├── manifest.yaml                  URCap metadata (ID, name, version)
├── package.json                   Build and install scripts
├── input_debouncer-frontend/      Angular frontend and behavior workers
│   └── src/app/components/
│       ├── input-debouncer-application-node/   The node UI, configuration, and URScript generation
│       └── input-debouncer-sidebar/            The Debounce Monitor sidebar
├── dist/                          Packaging input (generated)
└── target/                        Built .urcapx file (generated)
```

The URScript that declares the variables and runs the debounce thread is generated in `input_debouncer-frontend/src/app/components/input-debouncer-application-node/input-debouncer.script.ts`.

## License

This project is licensed under the Apache License, Version 2.0. See [LICENSE](LICENSE) for the full text.
