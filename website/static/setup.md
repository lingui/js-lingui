# Set up Lingui

Add Lingui to the project in the current folder. If the folder holds several apps, ask the user which one.

## 1. Ask for the locales

Ask the user which locales the app needs, source locale first (for example `en`, `de`, `fr`). The check in step 4 needs at least one locale besides the source.

## 2. Install the Lingui skills

```shell
npx skills add lingui/skills
```

This adds the Lingui Agent Skills to the project. If they don't load in this session, read them from the folder the installer reports.

## 3. Set up

If a Lingui skill covers framework setup for this stack, follow it. Otherwise, or if you can't install the skills, follow the matching docs page:

- Next.js App Router: https://lingui.dev/tutorials/react-rsc.md
- Other React apps, including Vite: https://lingui.dev/tutorials/react.md
- Vue: https://lingui.dev/tutorials/vue.md
- React Native: https://lingui.dev/tutorials/react-native.md
- Solid: https://lingui.dev/tutorials/solid.md
- Plain JavaScript: https://lingui.dev/tutorials/javascript.md
- All stacks: https://lingui.dev/installation.md

Wrap one visible string in a macro and translate it in one non-source catalog. Leave the rest of the app as it is unless the user asks.

## 4. Check that it works

The setup is done when you see the translated string in the running app. A passing build is not enough: with a wrong macro transform setup, the build can pass while the app shows the source text. If you can't open the app, tell the user which checks you ran and which you couldn't.

## 5. Report

Tell the user the stack you found, the packages you installed, the files you changed and what you checked. Remind them that the rest of the UI is not wrapped yet.
