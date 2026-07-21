import {
  formatFiles,
  generateFiles,
  joinPathFragments,
  names,
  Tree,
} from '@nx/devkit';
import { ServiceGeneratorSchema } from './schema';

export default async function serviceGenerator(
  tree: Tree,
  options: ServiceGeneratorSchema,
): Promise<void> {
  // Normalize the service name (kebab-case) so apps/<name> is consistent.
  const { fileName: name } = names(options.name);
  const port = options.port ?? 3010;
  const projectRoot = joinPathFragments('apps', name);

  // Scaffold the service from EJS templates. The generated project.json makes
  // the new app discoverable by Nx (targets mirror apps/core-api).
  generateFiles(tree, joinPathFragments(__dirname, 'files'), projectRoot, {
    name,
    port,
    tmpl: '',
  });

  await formatFiles(tree);
}
