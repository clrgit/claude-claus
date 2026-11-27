# Where the files of claus are. The one setting is HOME, made by the command
# (bin/claus) and handed on in the environment: the repository when claus is
# run from it, the directory of the package when it is installed
import os

HOME = os.environ.get('CLAUS_HOME') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
COMMAND = os.path.join(HOME, 'bin', 'claus')
SKILL = os.path.join(HOME, 'plugin', 'skills', 'claus', 'SKILL.md')

def template(name): return os.path.join(HOME, 'template', name)
